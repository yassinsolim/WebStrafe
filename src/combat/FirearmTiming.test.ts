import { describe, it, expect } from 'vitest';
import { FIREARM_TIMINGS, clipPlaybackRate } from './FirearmTiming';
import { RECOIL_PROFILES } from './Recoil';
import { getWeapon } from './weapons';

describe('firearm timing contract', () => {
  it('each gun times consistently: playback fits the interval, reload covers recovery', () => {
    for (const [id, timing] of Object.entries(FIREARM_TIMINGS)) {
      expect(timing.firePlaybackMs, id).toBeLessThanOrEqual(timing.fireIntervalMs);
      expect(timing.authoredFireClipMs, id).toBeGreaterThan(0);
      expect(timing.reloadMs, id).toBeGreaterThan(timing.fireIntervalMs);
    }
  });

  it('the timings agree with the weapon defs and the recoil profiles', () => {
    for (const id of ['deagle', 'awp'] as const) {
      const def = getWeapon(id);
      expect(def.fireIntervalMs).toBe(FIREARM_TIMINGS[id].fireIntervalMs);
      // the aim punch profile matches the gun the viewmodel fires
      expect(RECOIL_PROFILES[id]).toBeTruthy();
    }
  });

  it('the deagle keeps its snappy 225 ms cadence, the awp its bolt cycle', () => {
    expect(FIREARM_TIMINGS.deagle.fireIntervalMs).toBe(225);
    expect(FIREARM_TIMINGS.awp.fireIntervalMs).toBe(1500);
  });
});

describe('clipPlaybackRate', () => {
  it('a long authored clip plays faster to hit its target window', () => {
    // deagle's 430 ms clip in a 190 ms window
    expect(clipPlaybackRate(0.43, 190)).toBeCloseTo(0.43 / 0.19);
    // the awp's 1467 ms accent in 400 ms
    expect(clipPlaybackRate(1.467, 400)).toBeCloseTo(1.467 / 0.4);
  });

  it('a target longer than the clip slows it down below one', () => {
    expect(clipPlaybackRate(0.4, 800)).toBeCloseTo(0.5);
  });

  it('a zero or non-finite duration is rejected loudly', () => {
    expect(() => clipPlaybackRate(0, 100)).toThrow(/positive and finite/);
    expect(() => clipPlaybackRate(Number.NaN, 100)).toThrow();
    expect(() => clipPlaybackRate(0.5, 0)).toThrow(/positive and finite/);
    expect(() => clipPlaybackRate(0.5, Number.POSITIVE_INFINITY)).toThrow();
  });
});
