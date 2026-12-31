import { createHash } from 'node:crypto';
import { MathUtils } from 'three';
import { weaponMaxSpeed } from '../../src/combat/weapons';
import { MovementController } from '../../src/movement/MovementController';
import type { MoveInput, MovementSnapshot } from '../../src/movement/types';
import type { CollisionAdapter, CollisionWorld } from '../../src/world/CollisionWorld';
import type { MapMeta } from '../../src/world/types';
import { loadCollisionWorld, readLayout, readMeta, vec } from '../../src/world/__tests__/mapTestUtils';
import { DT, fullRun, type SurfLayout } from '../../src/world/__tests__/surfRiders';

// physics tick benchmark on the built maps: `npm run bench:physics`.
// records every tick of real runs (state, input, view), then replays them, so the
// numbers are MovementController.tick + CollisionWorld and not the rider bot.
// the hash covers every state after a tick: a pure speed-up must keep it.

interface RecordedTick {
  player: MovementController;
  before: MovementSnapshot;
  input: MoveInput;
}

const SURF_MAPS = ['surf_prismline', 'surf_lumen', 'surf_cascade', 'surf_vanta'];
const HOP_MAPS = ['aim_ochrecut', 'bhop_emberdrift'];
const TIMED_PASSES = 7;
const HEAP_SAMPLE_TICKS = 16;

const liveTick = MovementController.prototype.tick;

function record(run: () => void): RecordedTick[] {
  const ticks: RecordedTick[] = [];
  MovementController.prototype.tick = function recordTick(dt: number, input: MoveInput, world: CollisionAdapter): void {
    ticks.push({ player: this, before: this.captureState(), input: { ...input } });
    liveTick.call(this, dt, input, world);
  };
  try {
    run();
  } finally {
    MovementController.prototype.tick = liveTick;
  }
  return ticks;
}

/** autobhop from the spawn while swinging the view, so floors and walls both get hit */
function hopAround(world: CollisionWorld, meta: MapMeta): void {
  const player = new MovementController();
  player.setMaxSpeedCap(weaponMaxSpeed('knife'));
  player.applyMapCvars(meta.cvars);
  const spawn = meta.spawns![0];
  player.reset(vec(spawn.position), spawn.yawDeg ?? 0);
  for (let t = 0; t < 128 * 20; t += 1) {
    const side = Math.floor(t / 64) % 2 === 0 ? 1 : -1;
    player.setView(player.getYawRad() - side * MathUtils.degToRad(1.1), 0);
    player.tick(DT, { forwardMove: t < 64 ? 1 : 0, sideMove: side, jumpPressed: false, jumpHeld: true }, world);
    if (player.getFeetPosition().y < spawn.position[1] - 20) {
      player.reset(vec(spawn.position), spawn.yawDeg ?? 0);
    }
  }
}

function replay(ticks: RecordedTick[], world: CollisionWorld): number {
  const start = performance.now();
  for (const { player, before, input } of ticks) {
    player.restoreState(before);
    player.tick(DT, input, world);
  }
  return ((performance.now() - start) * 1000) / ticks.length;
}

function hashStates(ticks: RecordedTick[], world: CollisionWorld): string {
  const hash = createHash('sha256');
  for (const { player, before, input } of ticks) {
    player.restoreState(before);
    player.tick(DT, input, world);
    hash.update(JSON.stringify(player.captureState()));
  }
  return hash.digest('hex').slice(0, 12);
}

/** bytes allocated per tick: the sum of heap growth, skipping samples where a gc ran */
function allocatedPerTick(ticks: RecordedTick[], world: CollisionWorld): number {
  let bytes = 0;
  let counted = 0;
  let last = process.memoryUsage().heapUsed;
  for (let i = 0; i < ticks.length; i += 1) {
    const { player, before, input } = ticks[i];
    player.restoreState(before);
    player.tick(DT, input, world);
    if ((i + 1) % HEAP_SAMPLE_TICKS === 0) {
      const now = process.memoryUsage().heapUsed;
      if (now >= last) {
        bytes += now - last;
        counted += HEAP_SAMPLE_TICKS;
      }
      last = process.memoryUsage().heapUsed;
    }
  }
  return bytes / Math.max(1, counted);
}

const rows: Array<Record<string, string | number>> = [];
for (const id of [...SURF_MAPS, ...HOP_MAPS]) {
  const { world } = await loadCollisionWorld(id);
  const meta: MapMeta = readMeta(id);
  const runs: string[] = [];
  const ticks = record(() => {
    if (HOP_MAPS.includes(id)) {
      hopAround(world, meta);
      return;
    }
    const layout = readLayout<SurfLayout>(id);
    for (const side of ['left', 'right'] as const) {
      const run = fullRun(world, meta, layout, { side });
      runs.push(run.finished ? (run.timeMs / 1000).toFixed(2) : run.reason);
    }
  });
  const hash = hashStates(ticks, world);
  const passes = Array.from({ length: TIMED_PASSES }, () => replay(ticks, world)).sort((a, b) => a - b);
  rows.push({
    map: id,
    ticks: ticks.length,
    'us/tick': Number(passes[TIMED_PASSES >> 1].toFixed(2)),
    'KB/tick': Number((allocatedPerTick(ticks, world) / 1024).toFixed(2)),
    'run s (left, right)': runs.join(', '),
    hash,
  });
}
console.table(rows);
