/**
 * packs a map built by tools/blender/maps/build_<id>.py into public/maps/<id>/.
 *
 *   npx tsx tools/blender/maps/package_map.ts <id>
 *
 * scene.glb goes through the shared optimizer (meshopt) and its textures become
 * ktx2. collision.glb is copied untouched (plain float positions, the node server
 * parses it without the meshopt decoder). the lightmap becomes ktx2, a quarter of
 * the memory of a decoded webp. on maps with a wear layer both are webp: etc1s has
 * 5 bit colours, and two of them multiplied tint smooth shade pink and green. for
 * the same reason the land's colour ships apart from its light, see writeTerrain. the
 * menu thumbnail is webp, the preview renders are copied to docs/screenshots/maps/.
 */
import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NodeIO } from '@gltf-transform/core';
import sharp from 'sharp';
import { optimizeGlb } from '../../assets/optimize-glb';
import { instanceProps } from '../../world/instance-props';

const THUMB_MAX_BYTES = 60 * 1024;
/** etc1s quality of the scene's textures. cascade carries the most land, one step less keeps it under 12 MB sent */
const TEXTURE_QUALITY: Record<string, number> = { surf_cascade: 6 };
/** cascade's stages are in view together from the start. two of them joined still fit the 1/128 m grid the longest has anyway */
const JOIN_REACH: Record<string, number> = { surf_cascade: 500 };

async function sizeKb(file: string): Promise<number> {
  return Math.round((await stat(file)).size / 1024);
}

async function exists(file: string): Promise<boolean> {
  try {
    await stat(file);
    return true;
  } catch {
    return false;
  }
}

async function writeThumbnail(input: string, output: string): Promise<void> {
  // step the quality down until the card image fits the budget
  for (let quality = 82; quality >= 40; quality -= 6) {
    const buffer = await sharp(input).resize(480, 270, { fit: 'cover' }).webp({ quality, effort: 6 }).toBuffer();
    if (buffer.byteLength <= THUMB_MAX_BYTES || quality <= 40) {
      await writeFile(output, buffer);
      return;
    }
  }
}

/**
 * finished light of the land. its brightness is a grey ktx2: the shader takes no colour
 * from it and grey packs a sixth smaller. the colour is an eighth of the size, brightest
 * channel near full, so shade keeps its hue in 8 bits; what is black has none and turns grey.
 */
async function writeTerrain(input: string, grey: string, hue: string): Promise<void> {
  await sharp(input).removeAlpha().grayscale().toColourspace('srgb').png().toFile(grey);
  const { data, info } = await sharp(input).removeAlpha().resize(512, 512, { fit: 'fill' }).raw().toBuffer({ resolveWithObject: true });
  for (let i = 0; i < data.length; i += info.channels) {
    const top = Math.max(data[i], data[i + 1], data[i + 2]);
    for (let c = 0; c < 3; c += 1) data[i + c] = top < 4 ? 128 : Math.round((data[i + c] / top) * 230);
  }
  await sharp(data, { raw: info }).webp({ quality: 92, effort: 6, smartSubsample: true }).toFile(hue);
}

/** every corner of every triangle to the millimetre */
async function triangleKeys(file: string): Promise<string[]> {
  const keys: string[] = [];
  const point = [0, 0, 0];
  for (const mesh of (await new NodeIO().read(file)).getRoot().listMeshes()) {
    for (const primitive of mesh.listPrimitives()) {
      const position = primitive.getAttribute('POSITION')!;
      const indices = primitive.getIndices()!;
      for (let i = 0; i < indices.getCount(); i += 3) {
        keys.push([0, 1, 2].map((k) => position.getElement(indices.getScalar(i + k), point).map((v) => v.toFixed(3)).join(' ')).join(', '));
      }
    }
  }
  return keys.sort();
}

async function sameTriangles(a: string, b: string): Promise<boolean> {
  const [left, right] = await Promise.all([triangleKeys(a), triangleKeys(b)]);
  return left.length === right.length && left.every((key, i) => key === right[i]);
}

export async function packageMap(mapId: string): Promise<void> {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
  const tmp = path.join(root, '.blender-tmp', 'maps', mapId);
  const out = path.join(root, 'public', 'maps', mapId);
  const shots = path.join(root, 'docs', 'screenshots', 'maps');
  await mkdir(out, { recursive: true });
  await mkdir(shots, { recursive: true });

  let scene = path.join(tmp, 'scene.glb');
  if (await exists(path.join(tmp, 'props.json'))) {
    const dressed = path.join(tmp, 'scene_props.glb');
    await instanceProps(scene, dressed, path.join(tmp, 'props.json'), path.join(root, 'tools/blender/maps/props'), JOIN_REACH[mapId]);
    scene = dressed;
  }
  await optimizeGlb({
    input: scene,
    output: path.join(out, 'scene.glb'),
  // everything is built here first: a step that fails must not leave public/ half old, half new
  const packed = path.join(tmp, 'packed');
  await mkdir(packed, { recursive: true });
  const scene = path.join(packed, 'scene.glb');
  await optimizeGlb({
    input: path.join(tmp, 'scene.glb'),
    output: scene,
    textureSize: 1024,
    webp: true,
    simplifyRatio: null,
    dropFlatNormals: true,
    compactNormals: true,
    sharedGrid: true,
  });
  // node with the tsx loader instead of npx, which execFile cannot start on windows
  const ktx2 = (...args: string[]) =>
    execFileSync(process.execPath, ['--import', 'tsx', path.join(root, 'tools/assets/ktx2-textures.ts'), ...args], { stdio: 'inherit' });
  ktx2(path.join(out, 'scene.glb'), path.join(out, 'scene.glb'), '--quality', String(TEXTURE_QUALITY[mapId] ?? 8));
  // blender versions write the same mesh with other bytes, the shipped file only changes with its shape
  const collision = path.join(out, 'collision.glb');
  if (!(await exists(collision)) || !(await sameTriangles(path.join(tmp, 'collision.glb'), collision))) {
    await copyFile(path.join(tmp, 'collision.glb'), collision);
  }
  // the extra layers of finish_map in maplib.py
  const { environment } = JSON.parse(await readFile(path.join(tmp, 'meta.json'), 'utf8')) as {
    environment: { lightmaps?: { path: string; weather?: string }[]; terrain?: unknown; probes?: string };
  };
  // srgb rgb (indirect light) and linear alpha (sun visibility) in one texture
  for (const { path: light, weather } of environment.lightmaps ?? []) {
    if (weather) {
      await sharp(path.join(tmp, 'weather.png')).webp({ quality: 85, effort: 6, smartSubsample: true }).toFile(path.join(out, path.basename(weather)));
    }
    if (light.endsWith('.webp')) {
      await sharp(path.join(tmp, 'lightmap.png')).webp({ quality: 86, alphaQuality: 60, effort: 6, smartSubsample: true })
        .toFile(path.join(out, path.basename(light)));
    } else {
      ktx2(path.join(tmp, 'lightmap.png'), path.join(out, path.basename(light)));
    }
  }
  if (environment.terrain) {
    const grey = path.join(tmp, 'terrain_grey.png');
    await writeTerrain(path.join(tmp, 'terrain.png'), grey, path.join(out, 'terrain_hue.webp'));
    ktx2(grey, path.join(out, 'terrain.ktx2'));
    await copyFile(path.join(root, 'tools/blender/maps/terrain/detail.webp'), path.join(out, 'terrain_detail.webp'));
  }
  if (environment.probes && await exists(path.join(tmp, 'probes.bin'))) {
    await copyFile(path.join(tmp, 'probes.bin'), path.join(out, 'probes.bin'));
  }
  await copyFile(path.join(tmp, 'meta.json'), path.join(out, 'meta.json'));
  // node itself, not npx: windows only has an npx.cmd, which execFile can't run
  const ktx2 = (...args: string[]) => execFileSync(
    process.execPath,
    ['--import', 'tsx', path.join(root, 'tools/assets/ktx2-textures.ts'), ...args],
    { cwd: root, stdio: 'inherit' },
  );
  ktx2(scene, scene);
  // srgb rgb (indirect light) and linear alpha (sun visibility) in one etc1s texture
  ktx2(path.join(tmp, 'lightmap.png'), path.join(packed, 'lightmap.ktx2'));
  await copyFile(path.join(tmp, 'collision.glb'), path.join(packed, 'collision.glb'));
  await copyFile(path.join(tmp, 'meta.json'), path.join(packed, 'meta.json'));
  for (const file of ['scene.glb', 'collision.glb', 'lightmap.ktx2', 'meta.json']) {
    await copyFile(path.join(packed, file), path.join(out, file));
  }

  // menu thumbnails are in-game shots (tools/shots/thumbnails.mjs); the blender
  // render only fills in for a new map, or when BLENDER_THUMB=1 asks for it
  const thumb = path.join(out, 'thumbnail.webp');
  if (await exists(path.join(tmp, 'thumb.png')) && (process.env.BLENDER_THUMB === '1' || !(await exists(thumb)))) {
    await writeThumbnail(path.join(tmp, 'thumb.png'), thumb);
  }
  // arena: optional extra shot for maps with a combat area
  for (const view of ['overview', 'eye', 'arena']) {
    const src = path.join(tmp, `${view}.png`);
    if (await exists(src)) {
      await sharp(src).png({ compressionLevel: 9, adaptiveFiltering: true, palette: true, quality: 95, dither: 0.6 })
        .toFile(path.join(shots, `${mapId}_${view}.png`));
    }
  }

  const files = ['scene.glb', 'collision.glb', 'lightmap.ktx2', 'lightmap.webp', 'weather.webp', 'terrain.ktx2', 'terrain_hue.webp', 'terrain_detail.webp', 'probes.bin',
    'sky.webp', 'thumbnail.webp', 'meta.json'];
  let total = 0;
  const rows: string[] = [];
  for (const file of files) {
    const full = path.join(out, file);
    if (!(await exists(full))) {
      continue;
    }
    const kb = await sizeKb(full);
    total += kb;
    rows.push(`${file} ${kb} KB`);
  }
  const stats = JSON.parse(await readFile(path.join(tmp, 'build_stats.json'), 'utf8')) as Record<string, unknown>;
  console.log(`[package_map] ${mapId}: ${rows.join(', ')}; total ${total} KB`);
  console.log(`[package_map] ${mapId}: ${JSON.stringify(stats)}`);
}

const isMain = process.argv[1] !== undefined
  && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
if (isMain) {
  const mapId = process.argv[2];
  if (!mapId || !/^[a-z0-9_]+$/.test(mapId)) {
    console.error('usage: package_map.ts <map_id>');
    process.exit(1);
  }
  packageMap(mapId).catch((error: unknown) => {
    console.error(error);
    process.exit(1);
  });
}
