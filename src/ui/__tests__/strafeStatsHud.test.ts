import { describe, expect, it } from 'vitest';
import { CHAIN_BREAK_GROUND_TICKS, StrafeStatsTracker, type StrafeTickSample } from '../../movement/StrafeStats';
import { normalizeStrafeStats } from '../hud/speedometerLogic';

const tick = (sample: Partial<StrafeTickSample>): StrafeTickSample => ({
  mode: 'air',
  jumped: false,
  speedBefore: 7,
  speedAfter: 7,
  yawDelta: 0,
  sideMove: 0,
  ...sample,
});

describe('the speedometer reads the movement strafe stats', () => {
  it('shows takeoff, gain, sync and jump count through a bhop chain', () => {
    const tracker = new StrafeStatsTracker();
    expect(normalizeStrafeStats(tracker.getStats())).toBeNull();

    tracker.record(tick({ jumped: true, speedBefore: 6 }));
    // one turning tick with the key and a gain, one turning against it
    tracker.record(tick({ sideMove: 1, yawDelta: -0.01, speedAfter: 7.1 }));
    tracker.record(tick({ sideMove: 1, yawDelta: 0.01 }));
    expect(normalizeStrafeStats(tracker.getStats())).toEqual({
      takeoffSpeed: 6,
      gain: null,
      syncPercent: 50,
      jumpCount: 1,
    });

    // on the ground between hops the finished jump stays up
    tracker.record(tick({ mode: 'ground' }));
    expect(normalizeStrafeStats(tracker.getStats())).toMatchObject({ takeoffSpeed: 6, syncPercent: 50, jumpCount: 1 });

    tracker.record(tick({ jumped: true, speedBefore: 7.5 }));
    expect(normalizeStrafeStats(tracker.getStats())).toMatchObject({ takeoffSpeed: 7.5, gain: 1.5, jumpCount: 2 });

    for (let i = 0; i <= CHAIN_BREAK_GROUND_TICKS; i += 1) {
      tracker.record(tick({ mode: 'ground' }));
    }
    expect(normalizeStrafeStats(tracker.getStats())).toBeNull();
  });

  it('does not read a sync under one percent as a fraction', () => {
    const tracker = new StrafeStatsTracker();
    tracker.record(tick({ jumped: true }));
    tracker.record(tick({ sideMove: 1, yawDelta: -0.01, speedAfter: 7.1 }));
    for (let i = 0; i < 124; i += 1) {
      tracker.record(tick({ sideMove: 1, yawDelta: 0.01 }));
    }
    expect(normalizeStrafeStats(tracker.getStats())?.syncPercent).toBeCloseTo(0.8);
  });
});
