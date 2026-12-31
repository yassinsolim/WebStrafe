import { describe, expect, it } from 'vitest';
import { AdaptiveResolution } from '../AdaptiveResolution';

function feed(ar: AdaptiveResolution, fps: number, seconds: number): void {
  const frameMs = 1000 / fps;
  for (let t = 0; t < seconds * 1000; t += frameMs) ar.sample(frameMs);
}

describe('AdaptiveResolution after the display slows down', () => {
  it('climbs back at 60 Hz after an earlier 144 Hz display', () => {
    const ar = new AdaptiveResolution();
    feed(ar, 144, 10);
    feed(ar, 40, 3);
    expect(ar.getScale()).toBeLessThan(0.7);
    feed(ar, 60, 300);
    expect(ar.getScale()).toBe(1);
  });

  it('a reset forgets the old refresh rate', () => {
    const ar = new AdaptiveResolution();
    feed(ar, 144, 10);
    ar.reset();
    feed(ar, 60, 3);
    feed(ar, 40, 2.05);
    expect(ar.getScale()).toBeLessThan(1);
    feed(ar, 60, 30);
    expect(ar.getScale()).toBe(1);
  });

  it('a short slow spell on a fast display does not climb early', () => {
    const ar = new AdaptiveResolution();
    feed(ar, 144, 10);
    feed(ar, 40, 2.05);
    const low = ar.getScale();
    // still well under the display's rate: the gpu is the limit
    feed(ar, 60, 20);
    expect(ar.getScale()).toBe(low);
  });
});
