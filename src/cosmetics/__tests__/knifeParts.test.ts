import { describe, expect, it } from 'vitest';
import { Vector3, type BufferGeometry } from 'three';
import { crossGuard, handleOutline, loft, pin, ring, slab, tube } from '../knife/parts';

const key = (v: Vector3) => [v.x, v.y, v.z].map((c) => Math.round(c * 1e7)).join(',');

/** corner positions of every triangle that has an area */
function triangles(geo: BufferGeometry): Vector3[][] {
  const pos = geo.getAttribute('position');
  const index = geo.getIndex()!;
  const out: Vector3[][] = [];
  for (let i = 0; i < index.count; i += 3) {
    const tri = [0, 1, 2].map((k) => new Vector3().fromBufferAttribute(pos, index.getX(i + k)));
    if (new Set(tri.map(key)).size === 3) out.push(tri);
  }
  return out;
}

/**
 * edges two neighbouring faces run along in the same direction: one of the two
 * faces the wrong way, so the front-side knife materials cull it
 */
function flippedEdges(geo: BufferGeometry): number {
  const seen = new Map<string, number>();
  for (const tri of triangles(geo)) {
    for (let k = 0; k < 3; k += 1) {
      const edge = `${key(tri[k])}>${key(tri[(k + 1) % 3])}`;
      seen.set(edge, (seen.get(edge) ?? 0) + 1);
    }
  }
  return [...seen.values()].filter((count) => count > 1).length;
}

function volume(geo: BufferGeometry): number {
  return triangles(geo).reduce((sum, [a, b, c]) => sum + a.dot(b.clone().cross(c)) / 6, 0);
}

const outline = handleOutline(0, 0.11, 0, 0.026, {});

describe('procedural knife parts', () => {
  const solids: Array<[string, () => BufferGeometry]> = [
    ['pin', () => pin(-0.05, 0.004, 0.003, -0.009, 0.009)],
    ['cross guard', () => crossGuard(0, 0.06, 0.008, 0.014, -0.004)],
    ['handle', () => loft([0, -0.03, -0.1].map((x) => ring(x, 0, 0.012, 0.013, 0.009, 16)))],
    ['tube', () => tube([new Vector3(0, 0, 0), new Vector3(-0.01, 0, 0.002), new Vector3(-0.02, 0.003, 0.002)], 0.002)],
    ['right slab', () => slab(outline, 0.001, 0.006, 1)],
    ['left slab', () => slab(outline, 0.001, 0.006, -1)],
  ];

  it.each(solids)('winds every face of a %s outward', (_name, build) => {
    const geo = build();
    expect(flippedEdges(geo)).toBe(0);
    expect(volume(geo)).toBeGreaterThan(0);
  });

  it('shows both flat ends of a pin from outside', () => {
    const ends = triangles(pin(-0.05, 0.004, 0.003, -0.009, 0.009))
      .filter((tri) => tri.every((p) => Math.abs(p.z - tri[0].z) < 1e-9));
    expect(ends).toHaveLength(24);
    for (const [a, b, c] of ends) {
      const normal = b.clone().sub(a).cross(c.clone().sub(a));
      expect(Math.sign(normal.z)).toBe(Math.sign(a.z));
    }
  });
});
