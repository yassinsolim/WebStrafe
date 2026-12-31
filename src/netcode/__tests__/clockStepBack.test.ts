import { describe, expect, it } from 'vitest';
import { InterpolationBuffer, type EntitySample } from '../InterpolationBuffer';
import { SendCadence } from '../SendCadence';

const sample = (t: number, x: number): EntitySample => ({
  t,
  position: [x, 0, 0],
  velocity: [0, 0, 0],
  yaw: 0,
  pitch: 0,
});

describe('a wall clock that steps back', () => {
  it('keeps sending instead of waiting for the old time to come round again', () => {
    const cadence = new SendCadence(20);
    for (let t = 60_000; t < 61_000; t += 10) cadence.due(t);
    let sent = 0;
    for (let t = 1_000; t < 2_000; t += 10) if (cadence.due(t)) sent += 1;
    expect(sent).toBeGreaterThanOrEqual(19);
    expect(sent).toBeLessThanOrEqual(21);
  });

  it('does not send early when only the rate goes up', () => {
    const cadence = new SendCadence(2);
    expect(cadence.due(0)).toBe(true);
    cadence.setRate(20);
    expect(cadence.due(10)).toBe(false);
  });

  it('follows the new samples of a remote whose clock went back', () => {
    const buffer = new InterpolationBuffer();
    for (let i = 0; i < 60; i += 1) buffer.push(sample(60_000 + i * 50, 0));
    for (let i = 0; i < 60; i += 1) buffer.push(sample(1_000 + i * 50, 5 + i * 0.01));
    expect(buffer.newest()?.t).toBe(1_000 + 59 * 50);
    expect(buffer.sampleAt(1_000 + 59 * 50)?.position[0]).toBeCloseTo(5.59, 5);
  });

  it('still slots in a packet that is only late', () => {
    const buffer = new InterpolationBuffer();
    buffer.push(sample(0, 0));
    buffer.push(sample(1_500, 3));
    expect(buffer.push(sample(750, 2))).toBe(true);
    expect(buffer.size()).toBe(3);
    expect(buffer.sampleAt(750)?.position[0]).toBeCloseTo(2, 5);
  });
});
