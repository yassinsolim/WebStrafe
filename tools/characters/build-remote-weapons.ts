/**
 * the guns other players hold, cut down from the first person ones.
 *
 *   npx tsx tools/characters/build-remote-weapons.ts
 *
 * reads public/viewmodels/v2/{awp,deagle}.glb and writes
 * public/characters/weapons/{awp,deagle}.glb: every part at rest joined into one
 * mesh (one draw call a gun), simplified, on the same atlas. the textures aren't
 * encoded again: the top mips of the ktx2 files are left out, so what stays is
 * bit for bit what the viewmodel shows from further away. scale and axes
 * (origin in the right hand, barrel along -z, metres) are kept.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stat } from 'node:fs/promises';
import { NodeIO, type Document } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dequantize, flatten, join, meshopt, prune, simplify, transformMesh, weld } from '@gltf-transform/functions';
import { read as readKtx, write as writeKtx } from 'ktx-parse';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/** triangle targets and the largest texture side, for a gun at 3 m or more */
const WEAPONS = [
  { id: 'awp', ratio: 0.16, textureSize: 512 },
  { id: 'deagle', ratio: 0.14, textureSize: 256 },
] as const;

/** leaves out the mips above `size` */
function dropTopMips(bytes: Uint8Array, size: number): Uint8Array {
  const ktx = readKtx(bytes);
  while (Math.max(ktx.pixelWidth, ktx.pixelHeight) > size && ktx.levels.length > 1) {
    ktx.levels.shift();
    ktx.globalData?.imageDescs.shift();
    ktx.pixelWidth >>= 1;
    ktx.pixelHeight >>= 1;
    ktx.levelCount--;
  }
  return writeKtx(ktx);
}

/** joins every part into one mesh in the gun's own frame */
async function joinParts(document: Document): Promise<void> {
  const scene = document.getRoot().listScenes()[0];
  await document.transform(dequantize(), flatten({ cleanup: false }));
  for (const node of scene.listChildren()) {
    const mesh = node.getMesh();
    if (!mesh) continue;
    transformMesh(mesh, node.getMatrix());
    node.setTranslation([0, 0, 0]).setRotation([0, 0, 0, 1]).setScale([1, 1, 1]);
    // the shader works tangents out where there are none; without them more seams close up
    for (const primitive of mesh.listPrimitives()) primitive.setAttribute('TANGENT', null);
  }
  await document.transform(join({ cleanup: false }), weld());
  // the sockets and the moving parts' pivots have nothing left to hold
  for (const node of scene.listChildren()) {
    if (!node.getMesh()) node.dispose();
  }
}

async function build(id: string, ratio: number, textureSize: number): Promise<void> {
  const io = new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
  const document = await io.read(path.join(ROOT, `public/viewmodels/v2/${id}.glb`));
  for (const texture of document.getRoot().listTextures()) {
    texture.setImage(dropTopMips(texture.getImage()!, textureSize));
  }
  await joinParts(document);
  await document.transform(
    simplify({ simplifier: MeshoptSimplifier, ratio, error: 0.01 }),
    prune({ keepAttributes: true }),
    meshopt({ encoder: MeshoptEncoder, level: 'medium' }),
  );
  const mesh = document.getRoot().listMeshes()[0];
  const triangles = mesh.listPrimitives().reduce((sum, p) => sum + p.getIndices()!.getCount() / 3, 0);
  const output = path.join(ROOT, `public/characters/weapons/${id}.glb`);
  await io.write(output, document);
  console.log(`[remote-weapons] ${id}: ${triangles} triangles, ${mesh.listPrimitives().length} primitive(s), ${((await stat(output)).size / 1024).toFixed(0)} KB`);
}

await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready, MeshoptSimplifier.ready]);
for (const weapon of WEAPONS) await build(weapon.id, weapon.ratio, weapon.textureSize);
