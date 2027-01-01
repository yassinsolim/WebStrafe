import net from 'node:net';
import { describe, expect, it, vi } from 'vitest';
import { LeaderboardService } from '../src/network/LeaderboardService';
import { PORT, SPAWN_PROTECTION_MS, TestClient, sleep, useWsServer, type Message } from './wsTestHarness';

// what a session on the dedicated server survives: malformed requests, resumes,
// and a client whose yaw has counted past a full turn.

useWsServer();

/** a request node's own http client refuses to write */
function rawRequest(text: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = net.connect(PORT, '127.0.0.1', () => socket.write(text));
    let reply = '';
    socket.on('data', (chunk) => { reply += chunk.toString(); });
    socket.on('close', () => resolve(reply));
    socket.on('error', reject);
    socket.setTimeout(3000, () => socket.destroy());
  });
}

interface Row { id: string; position: [number, number, number] }
const rowOf = (m: Message, id: string) => (m.players as Row[]).find((p) => p.id === id);

describe('dedicated server sessions', () => {
  it('answers a malformed URL or Host header instead of crashing', async () => {
    const reply = await rawRequest('GET // HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n');
    expect(reply).toContain('400');
    await rawRequest('GET /api/health HTTP/1.1\r\nHost: a b\r\nConnection: close\r\n\r\n');
    await rawRequest(
      'GET // HTTP/1.1\r\nHost: localhost\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n'
      + 'Sec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n',
    );
    const health = await fetch(`http://127.0.0.1:${PORT}/api/health`);
    expect(health.status).toBe(200);
  });

  it('takes a leaderboard run from the client', async () => {
    vi.stubEnv('VITE_API_BASE', `http://127.0.0.1:${PORT}`);
    const board = await new LeaderboardService().submitRun('session_board', 'Tester', 12_345, 'terrorist');
    vi.unstubAllEnvs();
    expect(board.map((e) => [e.name, e.timeMs])).toContainEqual(['Tester', 12_345]);
  });

  it('limits how many sessions one client starts', async () => {
    const start = () => fetch(`http://127.0.0.1:${PORT}/api/session/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mapId: 'session_limit' }),
    }).then((r) => r.status);
    const statuses = await Promise.all(Array.from({ length: 30 }, start));
    expect(statuses).toContain(200);
    expect(statuses.filter((s) => s === 429).length).toBeGreaterThanOrEqual(10);
  });

  it('keeps showing a player who has turned past a full circle', async () => {
    const [mover, watcher] = [await TestClient.open(), await TestClient.open()];
    await mover.enter('session_yaw', [0, 0, 0], 0);
    await watcher.enter('session_yaw', [0, 0, 5], 0);
    mover.stand([20, 0, 0], 6.4);
    const seen = await watcher.waitFor((m) => m.type === 'snapshot' && rowOf(m, mover.id)?.position[0] === 20);
    expect(seen).toBeDefined();
    mover.close();
    watcher.close();
  });

  it('does not show a player in a map before their first position there', async () => {
    const [joiner, watcher] = [await TestClient.open(), await TestClient.open()];
    await watcher.enter('session_origin', [0, 0, 5], 0);
    joiner.send({ type: 'join', mapId: 'session_origin', name: 'Joiner', model: 'terrorist' });
    await joiner.waitFor((m) => m.type === 'joined');
    await sleep(200);
    expect(watcher.messages.filter((m) => m.type === 'snapshot' && rowOf(m, joiner.id))).toEqual([]);
    joiner.stand([3, 0, 0], 0);
    await watcher.waitFor((m) => m.type === 'snapshot' && rowOf(m, joiner.id)?.position[0] === 3);
    joiner.close();
    watcher.close();
  });

  it('a resume keeps the health and position, and tells the client its health', async () => {
    const [attacker, victim] = [await TestClient.open(), await TestClient.open()];
    // yaw 0 looks along -z: the victim faces the attacker, so no backstab
    await victim.enter('session_resume', [0, 0, 0], 0);
    await attacker.enter('session_resume', [0, 0, -1.2], Math.PI);
    await sleep(SPAWN_PROTECTION_MS + 200);
    attacker.stand([0, 0, -1.2], Math.PI);
    victim.stand([0, 0, 0], 0);
    await sleep(50);
    attacker.swing('primary', [0, 1.6, -1.2], [0, 0, 1]);
    const hurt = await victim.waitFor((m) => m.type === 'health' && m.playerId === victim.id && Number(m.health) < 100);

    // what the client sends for pause, then resume
    victim.send({ type: 'combat-ready', ready: false });
    victim.clear();
    victim.send({ type: 'combat-ready', ready: true });
    victim.send({ type: 'join', mapId: 'session_resume', name: 'Tester', model: 'terrorist' });
    await victim.waitFor((m) => m.type === 'joined');
    const told = await victim.waitFor((m) => m.type === 'health' && m.playerId === victim.id);
    expect(told.health).toBe(hurt.health);

    attacker.clear();
    const seen = await attacker.waitFor((m) => m.type === 'snapshot');
    expect(rowOf(seen, victim.id)?.position).toEqual([0, 0, 0]);

    // the second stab adds to the first: the rejoin didn't heal
    await sleep(1200);
    victim.stand([0, 0, 0], 0);
    attacker.stand([0, 0, -1.2], Math.PI);
    await sleep(50);
    victim.clear();
    attacker.swing('primary', [0, 1.6, -1.2], [0, 0, 1]);
    const again = await victim.waitFor((m) => m.type === 'health' && m.playerId === victim.id);
    expect(Number(again.health)).toBeLessThan(Number(hurt.health));
    attacker.close();
    victim.close();
  });
});
