/**
 * packs raw poly haven downloads (cc0) into the small sources the map builds use.
 *
 *   npx tsx tools/assets/pack-cc0.ts <raw dir> [name or map ...]
 *
 * reads   <raw dir>/tex/<slug>/{d,n,r,a}.jpg   1k or larger diffuse, gl normal, roughness, ao
 *         <raw dir>/hdri/<slug>.hdr            4k equirect
 * writes  tools/blender/maps/textures/cc0/<name>_{albedo,normal,rough}.webp
 *         public/maps/<map>/sky.webp
 *
 * a sky is the upper hemisphere only, sun rotated to the middle column (the game
 * and the bake turn it to the map's sun azimuth), stored as t = c / (1 + c) with
 * srgb encoding, and scaled so the sky alone lights the ground with radiance 1.
 */
import { mkdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { FloatType } from 'three';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import sharp from 'sharp';

interface TexturePack {
  name: string;
  slug: string;
  albedo: number;
  normal: number;
  /** only where the gloss carries the look */
  rough?: number;
  /** lifts a stone that is darker than its place in the map */
  gain?: number;
  /** share of the ao painted into the albedo, less for a stone that is already stained */
  cavity?: number;
  /** levels the stones of a scan with few of them */
  even?: boolean;
}

const TEXTURES: TexturePack[] = [
  { name: 'limestone', slug: 'white_sandstone_blocks_02', albedo: 1024, normal: 512 },
  { name: 'travertine', slug: 'floor_tiles_02', albedo: 1024, normal: 512, gain: 2.1 },
  { name: 'terracotta', slug: 'clay_roof_tiles_02', albedo: 512, normal: 512 },
  { name: 'steel', slug: 'rusty_metal_04', albedo: 512, normal: 512, rough: 256 },
  { name: 'slate', slug: 'large_floor_tiles_02', albedo: 1024, normal: 1024, rough: 512, even: true },
  { name: 'quarry', slug: 'marble_cliff_03', albedo: 1024, normal: 512 },
  { name: 'gravel', slug: 'rocky_trail', albedo: 1024, normal: 512, gain: 1.15 },
  { name: 'basalt', slug: 'rock_wall_16', albedo: 1024, normal: 512, gain: 3 },
  { name: 'planks', slug: 'weathered_brown_planks', albedo: 512, normal: 512, gain: 1.8 },
  { name: 'plaster', slug: 'yellow_plaster', albedo: 512, normal: 512 },
  { name: 'ashlar', slug: 'large_sandstone_blocks_01', albedo: 1024, normal: 512, gain: 1.42, cavity: 0.3 },
  { name: 'courses', slug: 'sandstone_blocks_05', albedo: 1024, normal: 512, gain: 1.05 },
  { name: 'rubble', slug: 'rock_wall_11', albedo: 1024, normal: 512 },
  { name: 'socle', slug: 'large_sandstone_blocks_01', albedo: 1024, normal: 512, gain: 1.2 },
  { name: 'old_plaster', slug: 'rough_plaster_broken', albedo: 1024, normal: 512, gain: 1.35 },
  { name: 'flagstone', slug: 'rock_tile_floor', albedo: 1024, normal: 512 },
  { name: 'cobble', slug: 'cobblestone_floor_01', albedo: 1024, normal: 512, gain: 1.15 },
  { name: 'roof_old', slug: 'roof_09', albedo: 1024, normal: 512, gain: 1.1 },
  { name: 'roof_slate', slug: 'roof_slates_03', albedo: 512, normal: 512, gain: 1.2 },
  { name: 'fieldstone', slug: 'castle_wall_slates', albedo: 1024, normal: 512, gain: 1.2 },
];

interface SkyPack {
  map: string;
  slug: string;
}

const SKIES: SkyPack[] = [
  { map: 'surf_cascade', slug: 'evening_road_01_puresky' },
  { map: 'aim_ochrecut', slug: 'kloofendal_48d_partly_cloudy_puresky' },
  { map: 'bhop_emberdrift', slug: 'table_mountain_1_puresky' },
];

const SKY_WIDTH = 4096;
/** the directional light supplies the sun itself; this only has to look bright and bloom */
const SUN_CLAMP = 40;
/** brighter than this is sun, not sky, when measuring the sky's own light */
const SKY_MAX = 6;
/** how much of the ao map is painted into the albedo, for cracks smaller than a lightmap texel */
const CAVITY = 0.8;

const raw = process.argv[2];
if (!raw) {
  console.error('usage: npx tsx tools/assets/pack-cc0.ts <raw dir> [name or map ...]');
  process.exit(1);
}
const textureOut = 'tools/blender/maps/textures/cc0';
mkdirSync(textureOut, { recursive: true });
const kb = (file: string) => `${(statSync(file).size / 1024).toFixed(0)} KB`;

/** divides out how much each stone differs from its neighbours, so a repeat does not show as a chequer */
async function evenOut(color: Buffer, size: number): Promise<void> {
  const blurred = await sharp(color, { raw: { width: size, height: size, channels: 3 } })
    .extend({ top: size / 4, bottom: size / 4, left: size / 4, right: size / 4, extendWith: 'repeat' }).toColourspace('srgb').raw().toBuffer()
    .then((wide) => sharp(wide, { raw: { width: size * 1.5, height: size * 1.5, channels: 3 } }).blur(size / 14).raw().toBuffer());
  const mean = [0, 1, 2].map((c) => {
    let sum = 0;
    for (let i = c; i < color.length; i += 3) sum += color[i];
    return sum / (size * size);
  });
  for (let y = 0; y < size; y += 1) for (let x = 0; x < size; x += 1) for (let c = 0; c < 3; c += 1) {
    const i = (y * size + x) * 3 + c;
    const local = blurred[((y + size / 4) * size * 1.5 + x + size / 4) * 3 + c];
    color[i] = Math.max(0, Math.min(255, Math.round(color[i] * (0.2 + 0.8 * mean[c] / local))));
  }
}

const wanted = process.argv.slice(3);
for (const pack of TEXTURES.filter((t) => !wanted.length || wanted.includes(t.name))) {
  const source = (kind: string) => path.join(raw, 'tex', pack.slug, `${kind}.jpg`);
  const out = (kind: string) => path.join(textureOut, `${pack.name}_${kind}.webp`);
  const color = await sharp(source('d')).resize(pack.albedo, pack.albedo).removeAlpha().raw().toBuffer();
  const ao = await sharp(source('a')).resize(pack.albedo, pack.albedo).greyscale().raw().toBuffer();
  for (let i = 0; i < ao.length; i += 1) {
    const crevice = pack.cavity ?? CAVITY;
    const cavity = (1 - crevice + crevice * (ao[i] / 255)) * (pack.gain ?? 1);
    for (let c = 0; c < 3; c += 1) color[i * 3 + c] = Math.min(255, Math.round(color[i * 3 + c] * cavity));
  }
  if (pack.even) await evenOut(color, pack.albedo);
  await sharp(color, { raw: { width: pack.albedo, height: pack.albedo, channels: 3 } }).webp({ quality: 88 }).toFile(out('albedo'));
  await sharp(source('n')).resize(pack.normal, pack.normal).webp({ quality: 92, smartSubsample: true }).toFile(out('normal'));
  if (pack.rough) await sharp(source('r')).resize(pack.rough, pack.rough).greyscale().webp({ quality: 88 }).toFile(out('rough'));
  console.log(`${pack.name}: ${kb(out('albedo'))} albedo, ${kb(out('normal'))} normal`);
}

const encodeSrgb = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);

for (const sky of SKIES.filter((s) => !wanted.length || wanted.includes(s.map))) {
  const bytes = readFileSync(path.join(raw, 'hdri', `${sky.slug}.hdr`));
  const hdr = new HDRLoader().setDataType(FloatType)
    .parse(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
  const { width, height } = hdr;
  const data = hdr.data as Float32Array;
  const half = height / 2;
  if (width !== SKY_WIDTH) throw new Error(`${sky.slug}: expected a ${SKY_WIDTH} px wide equirect`);
  const luma = (i: number) => 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];

  // the sun is the centroid of everything near the peak, inside the brightest blob
  let peak = 0;
  let peakAt = 0;
  for (let p = 0; p < width * half; p += 1) {
    const l = luma(p * 4);
    if (l > peak) { peak = l; peakAt = p; }
  }
  const peakX = peakAt % width;
  let weight = 0;
  let offset = 0;
  let row = 0;
  let irradiance = 0;
  for (let y = 0; y < half; y += 1) {
    const elevation = Math.PI / 2 - ((y + 0.5) / height) * Math.PI;
    const solid = Math.sin(elevation) * Math.cos(elevation);
    for (let x = 0; x < width; x += 1) {
      const l = luma((y * width + x) * 4);
      irradiance += Math.min(l, SKY_MAX) * solid;
      if (l < peak * 0.3) continue;
      weight += 1;
      row += y;
      offset += ((x - peakX + width * 1.5) % width) - width / 2;
    }
  }
  const sunX = peakX + offset / weight + 0.5;
  const sunElevation = 90 - ((row / weight + 0.5) / height) * 180;
  // irradiance / pi of the clamped sky
  const mean = (irradiance * (2 * Math.PI / width) * (Math.PI / height)) / Math.PI;
  const shift = Math.round(sunX - width / 2);

  const pixels = Buffer.alloc(width * half * 3);
  for (let y = 0; y < half; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const from = (y * width + ((x + shift + width) % width)) * 4;
      const to = (y * width + x) * 3;
      const scale = 1 / mean;
      const limit = Math.min(1, SUN_CLAMP / Math.max(1e-6, luma(from) * scale));
      for (let c = 0; c < 3; c += 1) {
        const v = data[from + c] * scale * limit;
        pixels[to + c] = Math.round(encodeSrgb(v / (1 + v)) * 255);
      }
    }
  }
  const out = path.join('public/maps', sky.map, 'sky.webp');
  await sharp(pixels, { raw: { width, height: half, channels: 3 } }).webp({ quality: 88, smartSubsample: true, effort: 6 }).toFile(out);
  console.log(`${sky.map}: ${sky.slug}, sun elevation ${sunElevation.toFixed(1)}, ${kb(out)}`);
}
