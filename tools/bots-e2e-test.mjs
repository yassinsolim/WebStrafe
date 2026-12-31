// Bots E2E: connects one real WS client to an arena map and verifies the
// server-side bots (ENABLE_BOTS=true) appear in snapshots, move on real geometry,
// shoot the player, and stay within sane bounds (never noclip away).
// Run the server with: PORT=8790 ENABLE_BOTS=true BOTS_PER_MAP=2 tsx server/index.ts
import WebSocket from 'ws';

const PORT = process.env.PORT ?? '8790';
const URL = `ws://localhost:${PORT}/ws`;
const MAP = 'aim_ochrecut'; // arena map with collision.glb, bots start on side B
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function connect(name) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(URL);
    const st = { id: null, snapshots: [], healthOf: {}, deaths: [], shots: [] };
    const to = setTimeout(() => reject(new Error(`${name}: timeout`)), 8000);
    ws.on('open', () => ws.send(JSON.stringify({ type: 'join', mapId: MAP, name, model: 'terrorist' })));
    ws.on('message', (buf) => {
      const m = JSON.parse(buf.toString());
      if (m.type === 'joined') { st.id = m.id; clearTimeout(to); resolve({ ws, st }); }
      if (m.type === 'snapshot') st.snapshots.push(m);
      if (m.type === 'health') st.healthOf[m.playerId] = { health: m.health, alive: m.alive };
      if (m.type === 'death') st.deaths.push(m);
      if (m.type === 'shot') st.shots.push(m);
    });
    ws.on('error', reject);
  });
}

const botRows = (snap) => snap.players.filter((p) => p.id.startsWith('bot:'));
const finite = (p) => p.every((n) => Number.isFinite(n) && Math.abs(n) < 100000);

async function main() {
  const human = await connect('HUMAN');

  let spot = { position: [-3.2, 0.05, 48.5], yaw: 0 }; // a side A spawn, until the bots show up
  const place = () => human.ws.send(JSON.stringify({ type: 'state', position: spot.position, velocity: [0, 0, 0], yaw: spot.yaw, pitch: 0 }));
  const hold = async (ms, until = () => false) => {
    for (const end = Date.now() + ms; Date.now() < end && !until();) { place(); await sleep(50); }
  };
  // The server loads the map's collision before it spawns the bots.
  const botInView = () => human.st.snapshots.map((s) => botRows(s).at(-1)).find(Boolean);
  await hold(10_000, () => !!botInView());

  // Face the last bot from 14 m down its line of sight (a crate stands right in front
  // of the first). Bots only hunt players who are in combat, so enter it; they start
  // once the spawn protection has run out.
  const bot = botInView();
  if (bot) {
    const [x, y, z] = bot.position;
    spot = { position: [x - Math.sin(bot.yaw) * 14, y + 0.05, z - Math.cos(bot.yaw) * 14], yaw: bot.yaw - Math.PI };
  }
  await hold(200);
  human.ws.send(JSON.stringify({ type: 'combat-ready', ready: true }));

  const damaged = () => human.st.healthOf[human.st.id]?.health < 100 || human.st.deaths.some((d) => d.victimId === human.st.id);
  const botShots = () => human.st.shots.filter((s) => s.playerId.startsWith('bot:'));
  await hold(20_000, () => damaged() && botShots().length > 0);

  const snaps = human.st.snapshots.filter((s) => botRows(s).length > 0);
  const results = [];

  const first = snaps[0];
  const last = snaps[snaps.length - 1];
  results.push(['bots present in snapshots', snaps.length > 0]);
  results.push(['expected bot count (2)', first ? botRows(first).length === 2 : false]);

  // All bot positions finite & bounded (no noclip to infinity).
  const allBounded = snaps.every((s) => botRows(s).every((b) => finite(b.position)));
  results.push(['bot positions finite & bounded (no noclip)', allBounded]);

  // At least one bot moved a meaningful amount between first and last snapshot.
  let maxMove = 0;
  if (first && last) {
    for (const b0 of botRows(first)) {
      const b1 = botRows(last).find((b) => b.id === b0.id);
      if (b1) {
        const d = Math.hypot(b1.position[0] - b0.position[0], b1.position[1] - b0.position[1], b1.position[2] - b0.position[2]);
        maxMove = Math.max(maxMove, d);
      }
    }
  }
  results.push([`bots move over time (max move ${maxMove.toFixed(2)})`, maxMove > 0.5]);

  // Bots have health and are alive.
  results.push(['bots have health/alive', first ? botRows(first).every((b) => b.health > 0 && b.alive) : false]);

  // --- Combat: the bots found the human and shot at them. ---
  const shots = botShots();
  results.push(['bot damaged the human (offense works)', damaged()]);
  results.push([`bots broadcast gun shots (${shots.length})`, shots.length > 0 && shots.every((s) => s.weaponId !== 'knife')]);

  let ok = true;
  for (const [label, pass] of results) { console.log(`  ${pass ? 'PASS' : 'FAIL'}  ${label}`); if (!pass) ok = false; }
  human.ws.close();
  console.log(ok ? '\nBOTS E2E: ALL PASS' : '\nBOTS E2E: FAILURES');
  process.exit(ok ? 0 : 1);
}

main().catch((e) => { console.error('ERROR', e.message); process.exit(1); });
