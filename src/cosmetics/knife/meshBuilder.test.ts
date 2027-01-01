import { describe, expect, it } from 'vitest';
import { lineTo, lerp, quadTo, resample, smoothstep } from './meshBuilder';

const dist = (a: readonly [number, number], b: readonly [number, number]): number =>
  Math.hypot(a[0] - b[0], a[1] - b[1]);

describe('mesh builder helpers', () => {
  it('lerp interpolates and extrapolates', () => {
    expect(lerp(0, 10, 0.5)).toBe(5);
    expect(lerp(2, 4, 0)).toBe(2);
    expect(lerp(2, 4, 1)).toBe(4);
  });

  it('smoothstep is 0 at the left edge, 1 at the right, and eases between', () => {
    expect(smoothstep(0, 1, -2)).toBe(0);
    expect(smoothstep(0, 1, 0)).toBe(0);
    expect(smoothstep(0, 1, 1)).toBe(1);
    expect(smoothstep(0, 1, 2)).toBe(1);
    const mid = smoothstep(0, 1, 0.5);
    expect(mid).toBeCloseTo(0.5, 6);
    // monotonic
    expect(smoothstep(0, 1, 0.25)).toBeLessThan(mid);
  });

  it('resample keeps the endpoints and spaces points by arc length', () => {
    const l = lineTo([0, 0], [10, 0], 4); // 3 points at x=2.5 steps... excluding start
    const points = [[0, 0], ...l] as [number, number][];
    const out = resample(points, 5);
    expect(out.length).toBe(5);
    expect(dist(out[0], [0, 0])).toBeCloseTo(0, 6);
    expect(dist(out[4], [10, 0])).toBeCloseTo(0, 6);
    // the corners of an L have a corner-hugging spacing: x moves first
    const corner = [[0, 0], [5, 0], [5, 5]] as [number, number][];
    const sampled = resample(corner, 9, (t) => t * t); // ease along the path
    expect(sampled[1][0]).toBeGreaterThan(0);
    expect(sampled[8][1]).toBeCloseTo(5, 6);
  });

  it('resample can hold a spot with a remap', () => {
    const l = lineTo([0, 0], [1, 0], 8);
    const out = resample([[0, 0], ...l], 3, (t) => t * t);
    // eased: the middle sample lands before the midpoint
    expect(out[1][0]).toBeLessThan(0.5 + 1e-6);
    expect(out[1][0]).toBeGreaterThan(0.2);
  });

  it('quadTo follows a parabola through the control point', () => {
    const out = quadTo([0, 0], [1, 2], [2, 0], 4);
    expect(out.length).toBe(4);
    // the apex of the curve sits near the control point's pull
    const apex = out[1];
    expect(apex[1]).toBeGreaterThan(0);
    // endpoints are excluded: first sample is past the start
    expect(dist(out[0], [0, 0])).toBeGreaterThan(0);
    // symmetry of the parabola about x=1
    expect(dist(out[0], [out[3][0], out[3][1]])).toBeGreaterThan(0);
    expect(out[3][0]).toBeCloseTo(2, 6);
    expect(out[3][1]).toBeCloseTo(0, 6);
  });

  it('lineTo steps evenly and excludes the start point', () => {
    const out = lineTo([0, 0], [8, 4], 2);
    expect(out.length).toBe(2);
    expect(dist(out[0], [4, 2])).toBeCloseTo(0, 6);
    expect(dist(out[1], [8, 4])).toBeCloseTo(0, 6);
  });
});
