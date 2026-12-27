import { BufferAttribute, BufferGeometry, Float32BufferAttribute, Group, Mesh, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { repairShadingFrames } from '../shadingFrames';

describe('repairShadingFrames', () => {
  it('gives lost normals and tangents a direction and leaves the others alone', () => {
    const geometry = new BufferGeometry();
    // one triangle in the xz plane that faces up, and a sliver without area
    geometry.setAttribute('position', new Float32BufferAttribute([0, 0, 0, 0, 0, 1, 1, 0, 0, 5, 5, 5], 3));
    geometry.setIndex([0, 1, 2, 3, 3, 3]);
    // quantised like the optimised glbs
    geometry.setAttribute('normal', new BufferAttribute(new Int8Array([0, 0, 0, 0, 90, 90, 0, 127, 0, 0, 0, 0]), 3, true));
    geometry.setAttribute('tangent', new BufferAttribute(new Int8Array([0, 0, 0, -127, 127, 0, 0, 127, 0, 0, 0, 127, 0, 0, 0, 127]), 4, true));
    repairShadingFrames(new Group().add(new Mesh(geometry)));

    const normal = geometry.getAttribute('normal');
    const tangent = geometry.getAttribute('tangent');
    expect(normal.getY(0)).toBeCloseTo(1, 2);
    expect(normal.getZ(1)).toBeCloseTo(90 / 127, 2);
    expect(tangent.getX(1)).toBe(1);
    expect(tangent.getW(0)).toBe(-1);
    for (let i = 0; i < 4; i += 1) {
      const n = new Vector3().fromBufferAttribute(normal, i);
      const t = new Vector3().fromBufferAttribute(tangent, i);
      expect(n.length()).toBeCloseTo(1, 1);
      expect(t.length()).toBeCloseTo(1, 1);
      expect(Math.abs(n.dot(t))).toBeLessThan(0.02);
    }
  });
});
