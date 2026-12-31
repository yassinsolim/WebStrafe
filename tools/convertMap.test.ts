import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { findSceneFile, parseSpawn, upsertManifestEntry } from './convert-map';

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'convert-map-'));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

describe('map manifest', () => {
  it('a manifest that does not parse is left alone instead of replaced by one entry', async () => {
    const file = path.join(dir, 'manifest.json');
    const conflicted = '<<<<<<< HEAD\n{ "maps": [{ "id": "surf_a" }] }\n';
    await writeFile(file, conflicted);

    await expect(upsertManifestEntry({ id: 'surf_b' }, file)).rejects.toThrow(/not valid JSON/);
    expect(await readFile(file, 'utf8')).toBe(conflicted);
  });

  it('converting a map again keeps its hand-written fields and the other maps', async () => {
    const file = path.join(dir, 'manifest.json');
    await writeFile(file, JSON.stringify({ maps: [
      { id: 'surf_b', author: 'old', modes: ['surf', 'combat'], thumbnailPath: '/b.webp' },
      { id: 'surf_a' },
    ] }));

    await upsertManifestEntry({ id: 'surf_b', author: 'new' }, file);

    expect(JSON.parse(await readFile(file, 'utf8'))).toEqual({ maps: [
      { id: 'surf_a' },
      { id: 'surf_b', author: 'new', modes: ['surf', 'combat'], thumbnailPath: '/b.webp' },
    ] });
  });

  it('starts a manifest when there is none', async () => {
    const file = path.join(dir, 'maps', 'manifest.json');
    await upsertManifestEntry({ id: 'surf_a' }, file);
    expect(JSON.parse(await readFile(file, 'utf8'))).toEqual({ maps: [{ id: 'surf_a' }] });
  });
});

describe('converter input', () => {
  it('picks the scene over a collision mesh that sorts first', async () => {
    await writeFile(path.join(dir, 'collision.glb'), '');
    await writeFile(path.join(dir, 'scene.gltf'), '');
    expect(await findSceneFile(dir, ['.glb', '.gltf', '.obj'])).toBe(path.join(dir, 'scene.gltf'));
  });

  it('reads x,y,z with an optional yaw and refuses anything else', () => {
    expect(parseSpawn('1, 2,3')).toEqual({ x: 1, y: 2, z: 3, yaw: 0 });
    expect(parseSpawn('1,2,3,90')).toEqual({ x: 1, y: 2, z: 3, yaw: 90 });
    for (const bad of ['1,,3', '1,2', '1,2,Infinity', '1,2,3,4,5', '1,2,x', '']) {
      expect(() => parseSpawn(bad), bad).toThrow(/Invalid --spawn/);
    }
  });
});
