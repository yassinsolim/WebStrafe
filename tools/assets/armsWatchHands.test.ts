import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NodeIO, type Primitive } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import { beforeAll, describe, expect, it } from 'vitest';

const GLB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../public/viewmodels/v2/arms.glb');

let io: NodeIO;

beforeAll(async () => {
  await MeshoptDecoder.ready;
  io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
});

/** area seen from above the dial (+y) and from below it, and the lowest normal y */
function facing(prim: Primitive): { up: number; down: number; minNormal: number } {
  const position = prim.getAttribute('POSITION')!;
  const normal = prim.getAttribute('NORMAL')!;
  const indices = prim.getIndices()!;
  const out = { up: 0, down: 0, minNormal: 1 };
  for (let t = 0; t < indices.getCount(); t += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => position.getElement(indices.getScalar(t + k), []));
    const y = ((b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2])) / 2;
    if (y > 0) out.up += y;
    else out.down -= y;
  }
  for (let i = 0; i < normal.getCount(); i++) out.minNormal = Math.min(out.minNormal, normal.getElement(i, [])[1]);
  return out;
}

// the materials are single sided: a hand that faces the dial is not drawn
describe('arms.glb watch hands', () => {
  it.each(['hour', 'minute', 'second'])('the %s hand faces the crystal', async (hand) => {
    const doc = await io.read(GLB);
    const mesh = doc.getRoot().listMeshes().find((m) => m.getName() === `watch_hand_${hand}_mesh`)!;
    for (const prim of mesh.listPrimitives()) {
      const { up, down, minNormal } = facing(prim);
      const label = `${hand} ${prim.getMaterial()?.getName()}`;
      expect(up, label).toBeGreaterThan(0);
      expect(down / up, label).toBeLessThan(0.01);
      expect(minNormal, label).toBeGreaterThan(-0.3);
    }
  });
});
