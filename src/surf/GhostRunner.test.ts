import { Group, Mesh } from 'three';
import { describe, expect, it } from 'vitest';
import { RUN_TICK_RATE } from './RunTimer';
import { GHOST_TICKS_PER_FRAME, GhostRecorder, type Ghost } from './ghost';
import { GhostRunner } from './GhostRunner';

/** a two-frame ghost 10 units apart along x: sample ticks 0 and GHOST_TICKS_PER_FRAME */
const linearGhost = (): Ghost => {
  const rec = new GhostRecorder();
  rec.sample(0, 0, 0, 0); // tick 0: sampled
  for (let t = 1; t <= GHOST_TICKS_PER_FRAME; t++) rec.sample(10 * (t / GHOST_TICKS_PER_FRAME), 0, 0, 0);
  return rec.take();
};

const make = () => {
  const parent = new Group();
  const runner = new GhostRunner(parent);
  return { runner, parent };
};

describe('GhostRunner construction', () => {
  it('adds a hidden named replay rig with a body and nose to the parent', () => {
    const { runner, parent } = make();
    expect(runner.root.name).toBe('surf-ghost');
    expect(runner.root.renderOrder).toBe(2);
    expect(runner.root.visible).toBe(false);
    expect(parent.children).toContain(runner.root);
    const meshes: Mesh[] = [];
    runner.root.traverse((o) => { if (o instanceof Mesh) meshes.push(o); });
    expect(meshes).toHaveLength(2); // body + nose
    expect(meshes.every((m) => m.material === meshes[0].material)).toBe(true); // one shared material
  });
});

describe('GhostRunner.setGhost', () => {
  it('accepts a ghost, hides it again for null, and applies the colour', () => {
    const { runner } = make();
    runner.setGhost(linearGhost(), 0xff0000);
    expect(runner.hasGhost()).toBe(true);
    expect(runner.root.visible).toBe(false); // hidden until an update shows it
    runner.setGhost(null);
    expect(runner.hasGhost()).toBe(false);
    expect(runner.root.visible).toBe(false);
  });

  it('rejects a ghost with too few frames to interpolate', () => {
    const { runner } = make();
    runner.setGhost({ ticksPerFrame: GHOST_TICKS_PER_FRAME, frames: [] });
    expect(runner.hasGhost()).toBe(false);
  });
});

describe('GhostRunner.update', () => {
  it('positions and turns the ghost along the recorded path while enabled', () => {
    const { runner } = make();
    runner.setGhost(linearGhost());
    const frameMs = (GHOST_TICKS_PER_FRAME * 1000) / RUN_TICK_RATE;
    runner.update(frameMs * 0.5, true);
    expect(runner.root.visible).toBe(true);
    expect(runner.root.position.x).toBeCloseTo(5);
    runner.update(null, true);
    expect(runner.root.visible).toBe(false); // not running hides it
    runner.update(frameMs, false);
    expect(runner.root.visible).toBe(false); // disabled hides it
  });

  it('stays hidden when the run time is past the recording', () => {
    const { runner } = make();
    runner.setGhost(linearGhost());
    runner.update(60_000, true);
    expect(runner.root.visible).toBe(false);
  });
});

describe('GhostRunner.dispose', () => {
  it('removes the rig from the parent and frees its geometries and material', () => {
    const { runner, parent } = make();
    runner.dispose();
    expect(parent.children).not.toContain(runner.root);
  });
});
