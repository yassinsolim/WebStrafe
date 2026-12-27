import { describe, expect, it } from 'vitest';
import { ProbeLight } from '../probeLight';
import type { SH9ProbeField, SH9Sample } from '../sh9Probes';

/** bright in front of x = 0, a tenth of it behind */
const field = {
  sample(position: { x: number }, sample: SH9Sample): SH9Sample {
    sample.coefficients.fill(position.x < 0 ? 1 : 0.1);
    sample.sunVisibility = position.x < 0 ? 1 : 0;
    return sample;
  },
} as unknown as SH9ProbeField;

const at = (x: number) => ({ x, y: 0, z: 0 });

describe('ProbeLight', () => {
  it('eases into a shadow crossed at surf speed, the same at any frame rate', () => {
    const after = (fps: number): number => {
      const light = new ProbeLight();
      light.follow(field, at(-0.01), 0);
      let most = 0;
      let before = light.current.coefficients[0];
      for (let frame = 1; frame <= fps / 10; frame += 1) {
        // 1800 units per second
        const now = light.follow(field, at((45 * frame) / fps), 1 / fps).coefficients[0];
        most = Math.max(most, before - now);
        before = now;
      }
      // no frame takes more than a fifth of the way
      expect(most).toBeLessThan(0.9 * 0.2);
      return before;
    };
    expect(after(60)).toBeCloseTo(after(240), 2);
    expect(after(120)).toBeLessThan(0.45);
  });

  it('has the light at once after a respawn, a map change and on the first frame', () => {
    const light = new ProbeLight();
    expect(light.follow(field, at(-20), 0.001).sunVisibility).toBe(1);
    expect(light.follow(field, at(20), 0.001).coefficients[26]).toBeCloseTo(0.1, 6);
    light.reset();
    expect(light.follow(field, at(-1), 0.001).coefficients[0]).toBe(1);
  });
});
