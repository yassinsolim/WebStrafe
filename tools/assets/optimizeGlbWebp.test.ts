import { Document, NodeIO } from '@gltf-transform/core';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { expect, it } from 'vitest';
import { optimizeGlb } from './optimize-glb';

interface GltfJson {
  extensionsRequired?: string[];
  textures: Array<{ source?: number; extensions?: Record<string, { source: number }> }>;
  images: Array<{ mimeType: string }>;
}

/** the json chunk as another loader sees it, gltf-transform itself forgives a missing declaration */
function glbJson(file: string): GltfJson {
  const glb = readFileSync(file);
  return JSON.parse(glb.subarray(20, 20 + glb.readUInt32LE(12)).toString('utf8')) as GltfJson;
}

it('declares EXT_texture_webp when some textures are kept lossless', async () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'optimize-webp-'));
  try {
    const document = new Document();
    const buffer = document.createBuffer();
    // prune turns a one-colour texture into a material factor, so vary the pixels
    const pixels = Buffer.from(Array.from({ length: 8 * 8 * 3 }, (_, i) => 120 + (i * 7) % 16));
    const png = await sharp(pixels, { raw: { width: 8, height: 8, channels: 3 } }).png().toBuffer();
    const normal = document.createTexture('steel_normal').setMimeType('image/png').setImage(png);
    const primitive = document.createPrimitive()
      .setAttribute('POSITION', document.createAccessor().setType('VEC3').setBuffer(buffer)
        .setArray(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0])))
      .setAttribute('TEXCOORD_0', document.createAccessor().setType('VEC2').setBuffer(buffer)
        .setArray(new Float32Array([0, 0, 1, 0, 0, 1])))
      .setMaterial(document.createMaterial('blade').setNormalTexture(normal));
    document.createScene().addChild(document.createNode().setMesh(document.createMesh().addPrimitive(primitive)));
    const input = path.join(directory, 'in.glb');
    const output = path.join(directory, 'out.glb');
    await new NodeIO().write(input, document);

    await optimizeGlb({ input, output, textureSize: 8, webp: true, simplifyRatio: null, losslessTexturePattern: /_normal$/ });

    const json = glbJson(output);
    expect(json.images[0].mimeType).toBe('image/webp');
    expect(json.extensionsRequired).toContain('EXT_texture_webp');
    expect(json.textures[0].source).toBeUndefined();
    expect(json.textures[0].extensions?.EXT_texture_webp.source).toBe(0);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
