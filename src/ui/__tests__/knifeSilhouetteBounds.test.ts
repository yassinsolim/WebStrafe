import { describe, expect, it } from 'vitest';
import { KNIVES } from '../../combat/knives';
import { knifeSilhouette } from '../menu/knifeSilhouette';

interface Box {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/** bounds of the path commands knifeSilhouette writes: M L h v a (half circles) Q z */
function pathBounds(d: string): Box {
  const box: Box = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  const add = (x: number, y: number): void => {
    box.minX = Math.min(box.minX, x);
    box.maxX = Math.max(box.maxX, x);
    box.minY = Math.min(box.minY, y);
    box.maxY = Math.max(box.maxY, y);
  };
  let x = 0;
  let y = 0;
  for (const [, command, args] of d.matchAll(/([MLhvaQz])([^MLhvaQz]*)/g)) {
    const n = (args.match(/-?[\d.]+(?:e-?\d+)?/g) ?? []).map(Number);
    if (command === 'M' || command === 'L') {
      [x, y] = n;
    } else if (command === 'h') {
      x += n[0];
    } else if (command === 'v') {
      y += n[0];
    } else if (command === 'a') {
      // a half circle: its far side is one radius above or below the chord
      expect(Math.abs(n[5])).toBeCloseTo(n[0] * 2, 4);
      add(x + n[5] / 2, y - n[0]);
      add(x + n[5] / 2, y + n[0]);
      x += n[5];
      y += n[6];
    } else if (command === 'Q') {
      const [cx, cy, ex, ey] = n;
      for (let t = 0; t <= 1; t += 0.05) {
        const u = 1 - t;
        add(u * u * x + 2 * u * t * cx + t * t * ex, u * u * y + 2 * u * t * cy + t * t * ey);
      }
      [x, y] = [ex, ey];
    }
    if (command !== 'z') add(x, y);
  }
  return box;
}

describe('knife silhouette framing', () => {
  it.each(KNIVES.map((knife) => [knife.id, knife] as const))('fits and centres %s in its viewBox', (_id, knife) => {
    const art = knifeSilhouette(knife);
    const [x, y, width, height] = art.viewBox.split(' ').map(Number);
    const parts = [art.blade, art.handle, art.guard].filter((d): d is string => d !== null).map(pathBounds);
    const left = Math.min(...parts.map((b) => b.minX)) - x;
    const right = x + width - Math.max(...parts.map((b) => b.maxX));
    const top = Math.min(...parts.map((b) => b.minY)) - y;
    const bottom = y + height - Math.max(...parts.map((b) => b.maxY));
    for (const margin of [left, right, top, bottom]) expect(margin).toBeGreaterThanOrEqual(0);
    // even margins, or the knife sits off centre in its card
    expect(Math.abs(left - right)).toBeLessThan(0.002);
    expect(Math.abs(top - bottom)).toBeLessThan(0.002);
  });
});
