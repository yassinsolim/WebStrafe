import { describe, expect, it } from 'vitest';
import { SourceClock } from '../SourceClock';

describe('SourceClock when the source clock falls behind', () => {
  it('locks on again soon after a remote clock paused (suspended laptop or phone)', () => {
    const clock = new SourceClock();
    let local = 0;
    for (let i = 0; i < 100; i += 1, local += 50) clock.observe(i * 50, local + 10);
    // the remote's performance.now() stood still for 10 s, then it sends at 20 Hz again
    local += 10_000;
    let source = 100 * 50;
    for (let i = 0; i < 40; i += 1, local += 50, source += 50) clock.observe(source, local + 10);
    expect(clock.toLocal(source)).toBeCloseTo(local + 10, 5);
    expect(clock.getRecommendedDelayMs()).toBeLessThan(150);
  });

  it('locks on again when the source restarts from zero', () => {
    const clock = new SourceClock();
    for (let i = 0; i < 50; i += 1) clock.observe(600_000 + i * 50, i * 50);
    for (let i = 0; i < 40; i += 1) clock.observe(i * 50, 5000 + i * 50);
    expect(clock.toLocal(0)).toBeCloseTo(5000, 5);
  });

  it('keeps the mapping when a stalled connection delivers its backlog at once', () => {
    const clock = new SourceClock();
    for (let i = 0; i < 100; i += 1) clock.observe(i * 50, i * 50 + 10);
    // nothing arrives for 4 s, then the queued samples land within a few ms
    const stallEnd = 100 * 50 + 4000;
    for (let i = 0; i < 80; i += 1) clock.observe(5000 + i * 50, stallEnd + 10 + i * 0.1);
    for (let i = 80; i < 90; i += 1) clock.observe(5000 + i * 50, 5000 + i * 50 + 10);
    expect(clock.toLocal(5000)).toBeCloseTo(5010, 5);
  });
});
