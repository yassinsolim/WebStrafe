import { describe, expect, it } from 'vitest';
import { SpeedFeel, speedAmount, widenFov } from '../SpeedFeel';

const DT = 1 / 120;

function fly(feel: SpeedFeel, seconds: number, speed: number, verticalSpeed = 0, active = true): void {
  for (let t = 0; t < seconds; t += DT) {
    feel.update(DT, { speed, verticalSpeed, grounded: false, active });
  }
}

function landingDepth(fallSpeed: number, dt: number): number {
  const feel = new SpeedFeel();
  feel.update(dt, { speed: fallSpeed, verticalSpeed: -fallSpeed, grounded: false, active: true });
  let lowest = 0;
  for (let t = 0; t < 0.5; t += dt) {
    feel.update(dt, { speed: 0, verticalSpeed: 0, grounded: true, active: true });
    lowest = Math.min(lowest, feel.getEyeOffset());
  }
  expect(feel.getEyeOffset()).toBeGreaterThan(-0.002);
  return lowest;
}

describe('SpeedFeel', () => {
  it('leaves the picture alone at running and strafe jump speed', () => {
    expect(speedAmount(6.35)).toBe(0);
    const feel = new SpeedFeel();
    fly(feel, 1, 12);
    expect(feel.getFov(100)).toBeCloseTo(100, 6);
  });

  it('opens the view by a few degrees on a fast line and closes it again on the ground', () => {
    const feel = new SpeedFeel();
    fly(feel, 2, 50);
    expect(feel.getFov(100)).toBeGreaterThan(104);
    expect(feel.getFov(100)).toBeLessThan(109);
    for (let i = 0; i < 240; i += 1) {
      feel.update(DT, { speed: 50, verticalSpeed: 0, grounded: true, active: true });
    }
    expect(feel.getFov(100)).toBeCloseTo(100, 1);
  });

  it('stays below 180 degrees at the widest setting', () => {
    expect(widenFov(130, 1)).toBeLessThan(140);
  });

  it('dips on landing by the same depth at any frame rate, capped for long falls', () => {
    const jump = landingDepth(7.5, 1 / 240);
    expect(jump).toBeLessThan(-0.03);
    expect(landingDepth(7.5, 1 / 60)).toBeCloseTo(jump, 2);
    expect(landingDepth(60, 1 / 240)).toBeGreaterThanOrEqual(-0.0751);
  });

  it('does nothing when switched off', () => {
    const feel = new SpeedFeel();
    fly(feel, 1, 50, -30, false);
    feel.update(DT, { speed: 0, verticalSpeed: 0, grounded: true, active: false });
    feel.update(DT, { speed: 0, verticalSpeed: 0, grounded: true, active: false });
    expect(feel.getAmount()).toBe(0);
    expect(feel.getEyeOffset()).toBeCloseTo(0, 9);
  });
});
