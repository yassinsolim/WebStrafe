import { Mesh, Vector3, type BufferGeometry, type Object3D } from 'three';

/** a quantised unit vector never gets this short, only one that was lost does */
const LOST = 0.05;

const a = new Vector3();
const b = new Vector3();
const c = new Vector3();

/**
 * slivers come out of the exporter with normals and tangents of length zero. a shader
 * normalises those to nan, bloom spreads one such pixel into a white blob. lost
 * normals are taken from the triangles, lost tangents from any direction in the surface.
 */
export function repairShadingFrames(root: Object3D): void {
  root.traverse((child) => {
    if (child instanceof Mesh) repairGeometry(child.geometry);
  });
}

function repairGeometry(geometry: BufferGeometry): void {
  const normal = geometry.getAttribute('normal');
  if (!normal) return;
  const position = geometry.getAttribute('position');
  const lost = new Map<number, Vector3>();
  for (let i = 0; i < normal.count; i += 1) {
    if (a.fromBufferAttribute(normal, i).length() < LOST) lost.set(i, new Vector3());
  }
  if (lost.size > 0) {
    const index = geometry.getIndex();
    const corners = index?.count ?? position.count;
    for (let i = 0; i + 2 < corners; i += 3) {
      const face = [i, i + 1, i + 2].map((k) => index?.getX(k) ?? k);
      if (!face.some((k) => lost.has(k))) continue;
      a.fromBufferAttribute(position, face[0]);
      b.fromBufferAttribute(position, face[1]).sub(a);
      c.fromBufferAttribute(position, face[2]).sub(a);
      b.cross(c);
      for (const k of face) lost.get(k)?.add(b);
    }
    for (const [i, sum] of lost) {
      if (sum.lengthSq() === 0) sum.set(0, 1, 0);
      sum.normalize();
      normal.setXYZ(i, sum.x, sum.y, sum.z);
    }
    normal.needsUpdate = true;
  }

  const tangent = geometry.getAttribute('tangent');
  if (!tangent) return;
  let changed = false;
  for (let i = 0; i < tangent.count; i += 1) {
    if (a.fromBufferAttribute(tangent, i).length() >= LOST) continue;
    b.fromBufferAttribute(normal, i);
    a.set(1, 0, 0);
    if (Math.abs(b.x) > 0.8) a.set(0, 1, 0);
    a.cross(b).normalize();
    tangent.setXYZW(i, a.x, a.y, a.z, tangent.getW(i) < 0 ? -1 : 1);
    changed = true;
  }
  if (changed) tangent.needsUpdate = true;
}
