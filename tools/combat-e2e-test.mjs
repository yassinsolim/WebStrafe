// Combat netcode E2E: two real WS clients against a running server. One shoots
// the other; verifies hit, health drop, death, and respawn broadcasts.
// Requires the dev server running (npm run dev) or `tsx server/index.ts`. PORT picks another port.
import WebSocket from 'ws';

const URL = `ws://localhost:${process.env.PORT ?? '8787'}/ws`;
const MAP = 'combat_e2e_map';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** SPAWN_PROTECTION_MS (3500) plus slack: nobody can be hit until it runs out */
const PROTECTION_MS = 3800;
/** AWP fire interval (1500) plus slack */
const AWP_CYCLE_MS = 1700;

function connect(name) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(URL);
    const st = { id: null, events: [], healthOf: {}, deaths: [], respawns: [], shots: [] };
    const to = setTimeout(() => reject(new Error(`${name}: timeout`)), 8000);
    ws.on('open', () => ws.send(JSON.stringify({ type: 'join', mapId: MAP, name, model: 'terrorist' })));
    ws.on('message', (buf) => {
      const m = JSON.parse(buf.toString());
      if (m.type === 'joined') { st.id = m.id; clearTimeout(to); resolve({ ws, st }); }
      if (m.type === 'hit') st.events.push(m);
      if (m.type === 'health') st.healthOf[m.playerId] = { health: m.health, alive: m.alive };
      if (m.type === 'death') st.deaths.push(m);
      if (m.type === 'respawn') st.respawns.push(m);
      if (m.type === 'shot') st.shots.push(m);
    });
    ws.on('error', reject);
  });
}

async function main() {
  const shooter = await connect('SHOOTER');
  const target = await connect('TARGET');

  // Position both: shooter at origin, target 8u down -Z, same map.
  const place = (c, pos) => c.ws.send(JSON.stringify({ type: 'state', position: pos, velocity: [0, 0, 0], yaw: 0, pitch: 0 }));
  const hold = async (ms) => {
    for (const end = Date.now() + ms; Date.now() < end;) { place(shooter, [0, 0, 0]); place(target, [0, 0, -8]); await sleep(40); }
  };
  await hold(200);

  // The server drops fire from players who haven't entered combat, and entering grants spawn protection.
  for (const c of [shooter, target]) c.ws.send(JSON.stringify({ type: 'combat-ready', ready: true }));
  shooter.ws.send(JSON.stringify({ type: 'equip', weaponId: 'awp' }));
  await hold(PROTECTION_MS);

  const results = [];
  const fire = (dir) => shooter.ws.send(JSON.stringify({ type: 'fire', origin: [0, 1.6, 0], dir }));
  const shotsSeen = () => target.st.shots.filter((s) => s.playerId === shooter.st.id);

  // Miss test first, while the target is alive and unprotected.
  fire([1, 0, 0]);
  await hold(300);
  results.push(['shot aimed away is broadcast as a miss', shotsSeen().length === 1 && shotsSeen()[0].result === 'miss']);
  results.push(['shot aimed away does not hit or kill', shooter.st.events.length === 0 && shooter.st.deaths.length === 0]);
  await hold(AWP_CYCLE_MS);

  // One AWP shot straight at the target.
  target.st.respawns.length = 0;
  shooter.st.respawns.length = 0;
  fire([0, 0, -1]);
  await hold(300);

  results.push(['hit broadcast received', shooter.st.events.some((e) => e.targetId === target.st.id)]);
  results.push(['target took lethal damage (death)', shooter.st.deaths.some((d) => d.victimId === target.st.id)]);
  results.push(['target health synced to 0/ dead', target.st.healthOf[target.st.id]?.alive === false]);

  // Wait for respawn (RESPAWN_DELAY_MS = 3000).
  await hold(3300);
  results.push(['target respawned', shooter.st.respawns.some((r) => r.playerId === target.st.id)]);
  results.push(['target health restored', (target.st.healthOf[target.st.id]?.health ?? 0) === 100]);

  let ok = true;
  for (const [label, pass] of results) { console.log(`  ${pass ? 'PASS' : 'FAIL'}  ${label}`); if (!pass) ok = false; }
  shooter.ws.close(); target.ws.close();
  console.log(ok ? '\nCOMBAT NETCODE E2E: ALL PASS' : '\nCOMBAT NETCODE E2E: FAILURES');
  process.exit(ok ? 0 : 1);
}

main().catch((e) => { console.error('ERROR', e.message); process.exit(1); });
