import { describe, it, expect } from 'vitest';
import { RemoteTimeline } from './RemoteTimeline';

describe('RemoteTimeline', () => {
  it('a peer seen for the first time renders just behind its newest sample', () => {
    const tl = new RemoteTimeline();
    tl.observe('alice', 1000, 5000); // 4 s ahead of the local clock
    // no update yet: render time comes straight off the offset, and the
    // recommended delay holds the newest sample back on purpose
    const t = tl.renderTime('alice', 5040);
    expect(t).not.toBeNull();
    // 40 ms of local progress, minus a default 40 ms delay: still at the sample
    expect(t as number).toBeLessThanOrEqual(1000 + 40);
    expect(t as number).toBeGreaterThan(900);
  });

  it('render time never moves backwards, even when the delay shrinks', () => {
    const tl = new RemoteTimeline();
    // samples with big jitter: the delay estimate drops later on
    tl.observe('bob', 0, 100);
    for (let i = 1; i <= 20; i++) {
      tl.observe('bob', i * 100, 100 + i * 100 + 80); // 80 ms of jitter
    }
    tl.update(16); // first update snaps the lead
    let last = tl.renderTime('bob', 2000);
    for (let f = 1; f <= 30; f++) {
      tl.update(16);
      const now = tl.renderTime('bob', 2000 + f * 16);
      expect(now).not.toBeNull();
      expect(now as number).toBeGreaterThanOrEqual(last as number);
      last = now;
    }
  });

  it('a slow sender gets a delay wide enough to stay interpolated', () => {
    const tl = new RemoteTimeline();
    // a big room: one sample every 550 ms
    for (let i = 0; i < 10; i++) {
      tl.observe('slow', i * 550, 1000 + i * 550);
    }
    expect(tl.delayMs('slow')).toBeGreaterThan(550);
    expect(tl.delayMs('slow')).toBeLessThanOrEqual(900);
  });

  it('a peer that left stops being rendered after forget', () => {
    const tl = new RemoteTimeline();
    tl.observe('gone', 0, 100);
    tl.update(16);
    expect(tl.renderTime('gone', 100)).not.toBeNull();
    tl.forget('gone');
    expect(tl.renderTime('gone', 100)).toBeNull();
    expect(tl.delayMs('gone')).toBe(40); // back to the default
  });

  it('peers are tracked separately', () => {
    const tl = new RemoteTimeline();
    tl.observe('a', 0, 0);
    tl.observe('b', 0, 5000); // b's clock reads 0 while ours reads 5 s
    tl.update(16);
    const ta = tl.renderTime('a', 100) as number;
    const tb = tl.renderTime('b', 100) as number;
    expect(ta).not.toBeNull();
    expect(tb).not.toBeNull();
    // each renders in its own source clock, so b's render time is 5 s behind
    expect(ta - tb).toBeGreaterThan(4000);
  });
});
