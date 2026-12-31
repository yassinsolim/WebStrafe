/**
 * Shrinks a GLB exported from Blender for the web build.
 *
 *   npx tsx tools/assets/optimize-glb.ts <in.glb> <out.glb> [--texture-size 1024] [--no-webp]
 *     [--keep-names] [--simplify 0.0-1.0]
 *
 * Steps: dedup, prune, weld, optional simplify, textures resized and re-encoded
 * as WebP (EXT_texture_webp), then meshopt compression (EXT_meshopt_compression)
 * with quantized attributes. Node names are kept because the runtime looks up
 * sockets, bones and moving parts by name.
 */
import { NodeIO, type Document, type Node, type Primitive, type vec3 } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTTextureWebP } from '@gltf-transform/extensions';
import {
  compressTexture,
  dedup,
  getBounds,
  meshopt,
  prune,
  simplify,
  textureCompress,
  weld,
} from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

interface Options {
  input: string;
  output: string;
  textureSize: number;
  webp: boolean;
  simplifyRatio: number | null;
  dropFlatNormals?: boolean;
  /** 8 bit octahedral normals: smaller, and enough for terrain and foliage */
  compactNormals?: boolean;
  losslessTexturePattern?: RegExp;
  /** static meshes keep their positions on one world grid, so an edge two meshes share stays closed */
  sharedGrid?: boolean;
}

function parseArgs(argv: string[]): Options {
  const positional: string[] = [];
  let textureSize = 1024;
  let webp = true;
  let simplifyRatio: number | null = null;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--texture-size') {
      textureSize = Number(argv[++i]);
    } else if (arg === '--no-webp') {
      webp = false;
    } else if (arg === '--simplify') {
      simplifyRatio = Number(argv[++i]);
    } else if (arg === '--keep-names') {
      // names are always kept, flag accepted for readability in scripts
    } else {
      positional.push(arg);
    }
  }
  if (positional.length !== 2) {
    throw new Error('usage: optimize-glb.ts <in.glb> <out.glb> [--texture-size N] [--no-webp] [--simplify r]');
  }
  return { input: positional[0], output: positional[1], textureSize, webp, simplifyRatio };
}

/**
 * baked map meshes with faceted shading don't need normals in the file: the game gets
 * the same ones from the triangles (alignNormals in MapEnvironment.ts)
 */
function dropFlatNormals(document: Document): void {
  const p = [0, 1, 2].map(() => [0, 0, 0]);
  const n = [0, 0, 0];
  const isFlat = (primitive: Primitive): boolean => {
    const indices = primitive.getIndices();
    const position = primitive.getAttribute('POSITION');
    const normal = primitive.getAttribute('NORMAL');
    if (!indices || !position || !normal) return false;
    for (let i = 0; i < indices.getCount(); i += 3) {
      const [a, b, c] = p.map((out, k) => position.getElement(indices.getScalar(i + k), out));
      const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
      const face = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      const length = Math.hypot(...face);
      if (length < 1e-6) continue;
      for (let k = 0; k < 3; k += 1) {
        normal.getElement(indices.getScalar(i + k), n);
        if ((n[0] * face[0] + n[1] * face[1] + n[2] * face[2]) / length < 0.99) return false;
      }
    }
    return true;
  };
  for (const mesh of document.getRoot().listMeshes()) {
    for (const primitive of mesh.listPrimitives()) {
      // the crown shade of a tree is in COLOR_0 as well, but the game gets the light of a prop per instance
      if (/^(leaf|prop)_/.test(primitive.getMaterial()?.getName() ?? '')) continue;
      const baked = primitive.getAttribute('TEXCOORD_1') ?? primitive.getAttribute('COLOR_0');
      const normal = primitive.getAttribute('NORMAL');
      if (baked && normal && isFlat(primitive)) {
        primitive.setAttribute('NORMAL', null);
        // only the root still holds it
        if (normal.listParents().length === 1) normal.dispose();
      }
    }
  }
}

const GRID_STEP = 1 / 256;

/**
 * meshopt gives every mesh a position grid of its own, which moves the two sides of an
 * edge between meshes a few mm apart and lets the black wall behind show through. here
 * static meshes round to one grid, coarser by powers of two only for those over 250 m.
 * returns what puts the exact node transforms back once meshopt has written its own
 */
function snapToSharedGrid(document: Document): () => void {
  const placed: { node: Node; centre: vec3; step: number }[] = [];
  const v = [0, 0, 0];
  for (const node of document.getRoot().listNodes()) {
    const mesh = node.getMesh();
    if (!mesh || node.getExtension('EXT_mesh_gpu_instancing') || node.getSkin() || node.listChildren().length > 0) continue;
    const identity = node.getWorldMatrix().every((value, i) => value === (i % 5 === 0 ? 1 : 0));
    if (!identity || mesh.listParents().filter((parent) => parent.propertyType === 'Node').length !== 1) continue;
    const { min, max } = getBounds(node);
    const half = Math.max(...min.map((low, k) => (max[k] - low) / 2));
    let step = GRID_STEP;
    while (half / step > 32766) step *= 2;
    const centre = min.map((low, k) => Math.round((low + max[k]) / 2 / step)) as vec3;
    for (const primitive of mesh.listPrimitives()) {
      const source = primitive.getAttribute('POSITION')!;
      const cells = new Int16Array(source.getCount() * 3);
      for (let i = 0; i < source.getCount(); i += 1) {
        source.getElement(i, v);
        for (let k = 0; k < 3; k += 1) cells[i * 3 + k] = Math.round(v[k] / step) - centre[k];
      }
      primitive.setAttribute('POSITION', source.clone().setArray(cells));
    }
    placed.push({ node, centre, step });
  }
  return () => {
    for (const { node, centre, step } of placed) {
      node.setTranslation(centre.map((cell) => cell * step) as vec3).setScale([step, step, step]);
    }
  };
}

export async function optimizeGlb(options: Options): Promise<void> {
  await MeshoptDecoder.ready;
  await MeshoptEncoder.ready;
  const io = new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({
      'meshopt.decoder': MeshoptDecoder,
      'meshopt.encoder': MeshoptEncoder,
    });
  const document = await io.read(options.input);
  const transforms = [
    // named materials are hooks (the knife finishes swap knife_edge, knife_accent...), so
    // identical ones with different names stay apart
    dedup({ keepUniqueNames: true }),
    // keepLeaves keeps empty socket nodes (grip points, muzzles) alive
    prune({ keepLeaves: true, keepAttributes: true }),
    weld(),
  ];
  if (options.simplifyRatio !== null && options.simplifyRatio < 1) {
    await MeshoptSimplifier.ready;
    transforms.push(simplify({ simplifier: MeshoptSimplifier, ratio: options.simplifyRatio, error: 0.001 }));
  }
  await document.transform(...transforms);
  if (options.dropFlatNormals) {
    dropFlatNormals(document);
  }
  if (document.getRoot().listTextures().length > 0) {
    if (options.losslessTexturePattern) {
      await Promise.all(document.getRoot().listTextures().map(texture =>
        compressTexture(texture, {
          encoder: sharp,
          targetFormat: options.webp ? 'webp' : undefined,
          resize: [options.textureSize, options.textureSize],
          quality: 88,
          lossless: Boolean(options.losslessTexturePattern?.test(texture.getName())
            || options.losslessTexturePattern?.test(texture.getURI())),
        }),
      ));
      // textureCompress declares this itself, the per-texture call does not
      if (document.getRoot().listTextures().some((texture) => texture.getMimeType() === 'image/webp')) {
        document.createExtension(EXTTextureWebP).setRequired(true);
      }
    } else {
      await document.transform(textureCompress({
        encoder: sharp,
        targetFormat: options.webp ? 'webp' : undefined,
        resize: [options.textureSize, options.textureSize],
        quality: 88,
      }));
    }
  }
  const restoreGrid = options.sharedGrid ? snapToSharedGrid(document) : null;
  await document.transform(meshopt({
    encoder: MeshoptEncoder,
    level: options.compactNormals ? 'high' : 'medium',
    // 16 bits leaves the snapped positions as they are
    ...(restoreGrid ? { quantizePosition: 16 } : {}),
  }));
  restoreGrid?.();
  await io.write(options.output, document);
  const before = (await stat(options.input)).size;
  const after = (await stat(options.output)).size;
  console.log(`[optimize-glb] ${options.input} ${(before / 1024).toFixed(0)} KB -> ${options.output} ${(after / 1024).toFixed(0)} KB`);
}

const isMain = process.argv[1] !== undefined
  && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
if (isMain) {
  optimizeGlb(parseArgs(process.argv.slice(2))).catch((error: unknown) => {
    console.error(error);
    process.exit(1);
  });
}
