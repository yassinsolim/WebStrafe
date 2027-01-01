import { describe, it, expect } from 'vitest';
import { SendCadence } from './SendCadence';

describe('SendCadence', () => {
  it('sends at the rate it was built with, in phase with the ticks', () => {
    const cadence = new SendCadence(30); // 33.33 ms interval
    const sent: number[] = [];
    for (let t = 0; t <= 500; t += 8) {
      if (cadence.due(t)) sent.push(t);
    }
    // 33.33 ms interval: about 15 sends in 500 ms
    expect(sent.length).toBeGreaterThanOrEqual(14);
    expect(sent.length).toBeLessThanOrEqual(16);
    // every gap between sends is one interval (no reset-to-zero aliasing)
    for (let i = 1; i < sent.length; i++) {
      const gap = sent[i] - sent[i - 1];
      expect(gap).toBeGreaterThan(24);
      expect(gap).toBeLessThan(43);
    }
  });

  it('keeps the phase: a late start does not shift the rhythm', () => {
    const cadence = new SendCadence(50); // 20 ms
    expect(cadence.due(0)).toBe(true); // first send marks the phase
    expect(cadence.due(10)).toBe(false);
    expect(cadence.due(20)).toBe(true);
    expect(cadence.due(25)).toBe(false); // 5 ms late, still under an interval
    expect(cadence.due(40)).toBe(true); // next due was 40, not 45
  });

  it('resyncs after a sleep instead of bursting', () => {
    const cadence = new SendCadence(20); // 50 ms interval
    expect(cadence.due(0)).toBe(true);
    expect(cadence.due(50)).toBe(true);
    // tab asleep for 5 seconds: one send, then the next is one interval later
    expect(cadence.due(5000)).toBe(true);
    expect(cadence.due(5001)).toBe(false);
    expect(cadence.due(5050)).toBe(true); // 5000 + 50
  });

  it('flushes the next send out immediately for state changes', () => {
    const cadence = new SendCadence(20);
    cadence.markSent(100);
    expect(cadence.due(110)).toBe(false);
    cadence.flush();
    expect(cadence.due(110)).toBe(true);
    // and the next one waits a whole interval from there
    expect(cadence.due(155)).toBe(false);
    expect(cadence.due(160)).toBe(true);
  });

  it('a clock stepping back starts the cadence over', () => {
    const cadence = new SendCadence(20);
    cadence.markSent(10000);
    // wall clock moved backwards by an hour
    expect(cadence.due(4000)).toBe(true);
  });

  it('a rate of zero or less still sends somewhere above half a hertz', () => {
    const cadence = new SendCadence(0);
    expect(cadence.getRate()).toBeCloseTo(0.5);
    cadence.setRate(-10);
    expect(cadence.getRate()).toBeCloseTo(0.5);
  });
});
