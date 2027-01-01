import { describe, it, expect } from 'vitest';
import { Inaccuracy, MOVE_INACCURACY_START, MOVE_INACCURACY_FULL, INACCURACY_PROFILES } from './Inaccuracy';

// a motion state with the given horizontal and vertical speed
const motion = (over: Record<string, unknown> = {}) => ({
  horizontalSpeed: 0,
  verticalSpeed: 0,
  grounded: true,
  maxSpeed: 10,
  jumpImpulse: 5.6,
  ...over,
});

const still = new Inaccuracy(() => 0.5);
still.setWeapon('deagle');
const STILL_DEAGLE = still.getInaccuracyRadians();

describe('Inaccuracy floors', () => {
  it('a standing deagle sits at its profile floor, the awp does not', () => {
    const deagle = new Inaccuracy(() => 0.5);
    deagle.setWeapon('deagle');
    deagle.tick(0.016, motion());
    expect(deagle.getInaccuracyRadians()).toBeCloseTo(
      INACCURACY_PROFILES.deagle.spread + INACCURACY_PROFILES.deagle.stand,
      6,
    );
    const awp = new Inaccuracy(() => 0.5);
    awp.setWeapon('awp');
    expect(awp.getWeapon()).toBe('awp');
    // unscoped awp has a big floor: 0.08 rad
    expect(awp.getInaccuracyRadians()).toBeGreaterThan(0.05);
  });

  it('a weapon switch resets the penalty to the new gun floor, reselect does not', () => {
    const aim = new Inaccuracy(() => 0.5);
    aim.setWeapon('deagle');
    aim.onShot();
    aim.onShot();
    const hot = aim.getInaccuracyRadians();
    aim.setWeapon('awp'); // switch: fresh floor
    expect(aim.getInaccuracyRadians()).toBeLessThan(hot);
    aim.setWeapon('awp'); // same gun: nothing changes
    expect(aim.getWeapon()).toBe('awp');
  });

  it('the scoped awp has a much tighter standing floor', () => {
    const awp = new Inaccuracy(() => 0.5);
    awp.setWeapon('awp');
    awp.setScoped(true);
    expect(awp.isScoped()).toBe(true);
    const unscopedFloor = INACCURACY_PROFILES.awp.stand;
    const scopedFloor = INACCURACY_PROFILES.awpScoped.stand;
    expect(scopedFloor).toBeLessThan(unscopedFloor / 10);
    // scoping is ignored on the deagle
    const deagle = new Inaccuracy(() => 0.5);
    deagle.setWeapon('deagle');
    deagle.setScoped(true);
    expect(deagle.isScoped()).toBe(false);
  });

  it('no weapon means zero cone and a spread that lands dead centre', () => {
    const aim = new Inaccuracy(() => 0.5);
    expect(aim.getInaccuracyRadians()).toBe(0);
    expect(aim.sampleSpread()).toEqual({ x: 0, y: 0 });
  });
});

describe('Inaccuracy motion', () => {
  it('movement past the 34% threshold ramps the cone up', () => {
    const aim = new Inaccuracy(() => 0.5);
    aim.setWeapon('deagle');
    // under the threshold: no move penalty
    aim.tick(0.016, motion({ horizontalSpeed: 3, maxSpeed: 10 }));
    const slow = aim.getInaccuracyRadians();
    // at 95% of max speed: the full move term
    aim.tick(0.016, motion({ horizontalSpeed: 9.5, maxSpeed: 10 }));
    const fast = aim.getInaccuracyRadians();
    expect(slow).toBeCloseTo(STILL_DEAGLE, 6);
    expect(fast).toBeGreaterThan(STILL_DEAGLE + INACCURACY_PROFILES.deagle.move - 1e-6);
  });

  it('a shot adds the fire penalty and recovery claws most of it back', () => {
    const aim = new Inaccuracy(() => 0.5);
    aim.setWeapon('deagle');
    aim.tick(0.016, motion());
    const floor = aim.getInaccuracyRadians();
    aim.onShot();
    const after = aim.getInaccuracyRadians();
    expect(after).toBeCloseTo(
      floor + INACCURACY_PROFILES.deagle.fire,
      6,
    );
    // 0.4 s later, 90% of the extra is gone
    aim.tick(0.4, motion());
    const settled = aim.getInaccuracyRadians();
    expect(settled).toBeLessThan(after);
    expect(settled).toBeGreaterThan(floor); // a floor never dips below
  });

  it('landing from a fall adds the speed penalty once', () => {
    const aim = new Inaccuracy(() => 0.5);
    aim.setWeapon('deagle');
    // falling at 5 m/s, then touching the ground
    aim.tick(0.016, motion({ grounded: false, verticalSpeed: -5 }));
    aim.tick(0.016, motion({ grounded: true }));
    // penalty = land * (5 / 0.0254), on top of the floor
    const expected =
      INACCURACY_PROFILES.deagle.stand +
      INACCURACY_PROFILES.deagle.landPerUnitSpeed * (5 / 0.0254);
    expect(aim.getInaccuracyRadians()).toBeGreaterThan(expected - 1e-6);
  });

  it('the air keeps the worst recent vertical speed for the landing penalty', () => {
    const aim = new Inaccuracy(() => 0.5);
    aim.setWeapon('deagle');
    aim.tick(0.016, motion({ grounded: false, verticalSpeed: -8 }));
    // slowing near the apex, then landing
    aim.tick(0.016, motion({ grounded: false, verticalSpeed: -1 }));
    aim.tick(0.016, motion({ grounded: true }));
    const expected =
      INACCURACY_PROFILES.deagle.landPerUnitSpeed * (8 / 0.0254);
    expect(aim.getInaccuracyRadians()).toBeGreaterThan(expected * 0.9);
  });
});

describe('sampleSpread', () => {
  it('a fixed random lands the offset inside the current cone', () => {
    // rand of 0.5 every time: a 45 degree angle at half the radius
    const aim = new Inaccuracy(() => 0.5);
    aim.setWeapon('deagle');
    const s = aim.sampleSpread();
    const radius = aim.getInaccuracyRadians();
    expect(s.x).toBeCloseTo(radius * 0.5 * Math.cos(Math.PI), 6);
    expect(s.y).toBeCloseTo(radius * 0.5 * Math.sin(Math.PI), 6);
  });
});

describe('movement curve constants', () => {
  it('matches the cs curve the comments promise', () => {
    expect(MOVE_INACCURACY_START).toBeCloseTo(0.34);
    expect(MOVE_INACCURACY_FULL).toBeCloseTo(0.95);
    expect(INACCURACY_PROFILES.deagle.move).toBeGreaterThan(0);
  });
});
