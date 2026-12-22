import { describe, expect, it } from 'vitest';
import { MathUtils, Vector3 } from 'three';
import { MovementController } from '../MovementController';
import type { MoveInput } from '../types';
import { emptyWorld, flatWorld, horizontalSpeed } from './testWorlds';

const DT = 1 / 128;
const IDLE: MoveInput = { forwardMove: 0, sideMove: 0, jumpPressed: false, jumpHeld: false };

/** runs the game loop's accumulator: one mouse read per frame, then the ticks it covers */
function frames(
  mc: MovementController,
  fps: number,
  seconds: number,
  frame: (now: number) => { lookCounts: number; input: MoveInput },
  drawn: (alpha: number) => void = () => {},
  world = emptyWorld(),
): void {
  let accumulator = 0;
  for (let n = 1; n <= seconds * fps; n += 1) {
    const { lookCounts, input } = frame((n - 1) / fps);
    accumulator += 1 / fps;
    mc.applyLookDelta(lookCounts, 0, 1);
    while (accumulator >= DT) {
      accumulator -= DT;
      mc.tick(DT, input, world, Math.max(0, 1 - accumulator * fps));
    }
    drawn(accumulator / DT);
  }
}

function strafeSpeed(fps: number): number {
  const mc = new MovementController();
  mc.reset(new Vector3(0, 0, 0), 0);
  mc.setVelocity(new Vector3(0, 0, -10));
  frames(mc, fps, 2, (now) => {
    // half second strafes at 150 deg/s, lined up with every frame rate below
    const dir = Math.floor(now * 2 + 1e-6) % 2 === 0 ? 1 : -1;
    return {
      lookCounts: (dir * MathUtils.degToRad(150)) / fps / 0.0022,
      input: { ...IDLE, sideMove: dir },
    };
  });
  return horizontalSpeed(mc.getVelocity());
}

describe('air strafing at different frame rates', () => {
  it.each([30, 60, 144, 240])('gains the same at %i fps as at one frame per tick', (fps) => {
    const reference = strafeSpeed(128);
    expect(reference).toBeGreaterThan(12);
    expect(Math.abs(strafeSpeed(fps) - reference)).toBeLessThan(0.25);
  });

  it('does not replay an old mouse turn after a teleport', () => {
    const mc = new MovementController();
    mc.applyLookDelta(500, 0, 1);
    mc.reset(new Vector3(0, 0, 0), 90);
    mc.tick(DT, { ...IDLE, forwardMove: 1 }, flatWorld(), 0);
    const velocity = mc.getVelocity();
    // yaw 90 looks along -x
    expect(velocity.x).toBeLessThan(0);
    expect(Math.abs(velocity.z)).toBeLessThan(1e-9);
  });
});

describe('drawn position', () => {
  it.each([60, 90, 144, 240])('moves the same distance every frame at %i fps', (fps) => {
    const mc = new MovementController();
    mc.reset(new Vector3(0, 0, 0), 0);
    mc.setVelocity(new Vector3(0, 0, -10));
    const drawn: number[] = [];
    frames(mc, fps, 1, () => ({ lookCounts: 0, input: IDLE }), (alpha) => {
      drawn.push(-mc.getRenderFeet(alpha, new Vector3()).z);
    });
    // the first frames may still be waiting for a first tick
    for (let i = 4; i < drawn.length; i += 1) {
      expect(drawn[i] - drawn[i - 1]).toBeCloseTo(10 / fps, 6);
    }
  });

  it('jumps straight to a teleport target', () => {
    const mc = new MovementController();
    mc.reset(new Vector3(0, 0, 0), 0);
    mc.setVelocity(new Vector3(0, 0, -10));
    mc.tick(DT, IDLE, emptyWorld());
    const target = new Vector3(100, 20, -50);
    mc.reset(target, 0);
    expect(mc.getRenderFeet(0, new Vector3()).distanceTo(target)).toBe(0);
    expect(mc.getRenderEyeHeight(0)).toBe(mc.getEyeHeight());
  });
});
