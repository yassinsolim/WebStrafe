import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Vector3 } from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { beforeAll, describe, expect, it } from 'vitest';
import { ArmorCharacter } from '../ArmorCharacter';
import { CharacterLibrary, type PartMesh } from '../library';
import { defaultLook, type CharacterLook } from '../look';

// a cape hangs from the shoulders: at speed the hem swings out behind while the
// top edge stays on the back. weighted to the lowest cloth bone only, the whole
// panel turns like a board around its hem and the top goes through the chest.
const GLB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../public/characters/armor.glb');
const RUN_SPEED = 8;

let library: CharacterLibrary;
beforeAll(async () => {
  await MeshoptDecoder.ready;
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  const gltf = await new Promise<GLTF>((resolve, reject) => loader.parse(readFileSync(GLB).buffer, '', resolve, reject));
  library = CharacterLibrary.fromGltf(gltf);
}, 60_000);

/** the part's vertices through the character's live skeleton */
function skinned(part: PartMesh, ch: ArmorCharacter): Vector3[] {
  ch.root.updateMatrixWorld(true);
  ch.skeleton.update();
  const m = ch.skeleton.boneMatrices!;
  return Array.from({ length: part.position.length / 3 }, (_, i) => {
    const [x, y, z] = part.position.subarray(i * 3, i * 3 + 3);
    const out = [0, 0, 0];
    for (let k = 0; k < 4; k += 1) {
      const w = part.skinWeight[i * 4 + k];
      const j = part.skinIndex[i * 4 + k] * 16;
      for (let r = 0; r < 3; r += 1) out[r] += w * (m[j + r] * x + m[j + 4 + r] * y + m[j + 8 + r] * z + m[j + 12 + r]);
    }
    return new Vector3().fromArray(out);
  });
}

describe('capes hang from the shoulders', () => {
  for (const [set, name] of [['anvil', 'half_cape'], ['vector', 'cloak']] as const) {
    for (const lod of [0, 1, 2]) {
      it(`${set} ${name} lod${lod}`, () => {
        const part = library.get('classItem', set, lod).find((p) => p.part === name)!;
        const look: CharacterLook = { ...defaultLook('terrorist'), skin: 'kit', classItem: set };
        const ch = new ArmorCharacter(library, look, 'terrorist', { pose: 'none' });
        const rest = skinned(part, ch);
        ch.setVelocity([0, 0, RUN_SPEED]);
        for (let i = 0; i < 180; i += 1) ch.update(1 / 60, i / 60);
        const moving = skinned(part, ch);
        ch.dispose();

        const heights = rest.map((v) => v.y);
        const top = Math.max(...heights);
        const hem = Math.min(...heights);
        const moved = moving.map((v, i) => v.distanceTo(rest[i]));
        const topMoved = Math.max(...moved.filter((_, i) => heights[i] > top - 0.05));
        const hemBack = Math.max(...rest.map((v, i) => (heights[i] < hem + 0.05 ? v.z - moving[i].z : 0)));
        expect(topMoved).toBeLessThan(0.05);
        expect(hemBack).toBeGreaterThan(0.15);
      });
    }
  }
});
