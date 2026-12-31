import { describe, expect, it } from 'vitest';
import type { BufferGeometry } from 'three';
import { KNIVES } from '../../combat/knives';
import { buildBlade } from '../knife/blade';
import { bladeCurves } from '../knife/profiles';

/**
 * area of blade side faces that point into the blade, as a share of all side
 * area. bands that run backwards across the section show up here.
 */
function foldedShare(geometry: BufferGeometry): number {
  const p = geometry.getAttribute('position');
  const index = geometry.getIndex()!;
  let folded = 0;
  let total = 0;
  for (let i = 0; i < index.count; i += 3) {
    const [a, b, c] = [index.getX(i), index.getX(i + 1), index.getX(i + 2)];
    const side = Math.sign(p.getZ(a) + p.getZ(b) + p.getZ(c));
    // the spine, edge and heel faces reach across to the other side
    if ([a, b, c].some((v) => p.getZ(v) * side < 0) || side === 0) continue;
    const nz = (p.getX(b) - p.getX(a)) * (p.getY(c) - p.getY(a)) - (p.getY(b) - p.getY(a)) * (p.getX(c) - p.getX(a));
    total += Math.abs(nz);
    if (nz * side < 0) folded += Math.abs(nz);
  }
  return folded / total;
}

describe('blade cross section bands', () => {
  for (const { id, shape } of KNIVES) {
    for (const withFuller of [false, true]) {
      it(`${id}${withFuller ? ' with a fuller' : ''} has no band folded back over another`, () => {
        const curves = bladeCurves(shape.profile, shape.bladeLength, shape.bladeHeight);
        if (shape.pair) curves.doubleEdgeFrom = 0.04;
        const { geometry } = buildBlade({
          curves,
          thickness: shape.bladeThickness,
          grind: shape.grind ?? 'flat',
          grindHeight: 0.66,
          ricasso: 0.1,
          stations: 52,
          fuller: withFuller ? { from: 0.06, to: 0.5, low: 0.47, high: 0.6, depth: shape.bladeThickness * 0.2 } : undefined,
        });
        expect(foldedShare(geometry)).toBeLessThan(0.002);
      });
    }
  }
});
