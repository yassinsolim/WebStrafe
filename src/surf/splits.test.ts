import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { formatDelta, splitDeltaMs } from './splits';
import { RUN_TICK_RATE, type RunSplit } from './RunTimer';

const split = (stage: number, ticks: number): RunSplit => ({
  stage,
  ticks,
  checkpoint: { x: 0, y: 0, z: 0 },
  radius: 32,
});

describe('formatDelta', () => {
  it('keeps the sign and three decimals, that is what surfers read', () => {
    expect(formatDelta(1204)).toBe('+1.204');
    expect(formatDelta(-380)).toBe('-0.380');
    expect(formatDelta(0)).toBe('+0.000');
    expect(formatDelta(-5)).toBe('-0.005');
  });

  it('rolls past a minute into m:ss.mmm', () => {
    expect(formatDelta(65_500)).toBe('+1:05.500');
    expect(formatDelta(-60_000)).toBe('-1:00.000');
  });
});

describe('splitDeltaMs', () => {
  it('compares the same checkpoint against the reference run', () => {
    // 128 ticks/s: 256 ticks is exactly 2 s
    const run = [split(0, 256), split(1, 512)];
    const ref = [split(0, 192), split(1, 640)];
    expect(splitDeltaMs(run[0], ref)).toBe(500); // 2.0 s - 1.5 s
    expect(splitDeltaMs(run[1], ref)).toBe(-1000); // 4.0 s - 5.0 s
  });

  it('a checkpoint the reference never reached is not a delta', () => {
    const run = [split(5, 640)];
    expect(splitDeltaMs(run[0], [split(0, 128)])).toBeNull();
    expect(splitDeltaMs(run[0], null)).toBeNull();
  });
});
