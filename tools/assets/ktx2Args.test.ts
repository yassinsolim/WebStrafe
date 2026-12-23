import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { afterAll, beforeAll, expect, it } from 'vitest';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
let directory: string;
let png: string;

beforeAll(async () => {
  directory = mkdtempSync(path.join(tmpdir(), 'ktx2-args-'));
  png = path.join(directory, 'lightmap.png');
  await sharp({ create: { width: 4, height: 4, channels: 3, background: '#fff' } }).png().toFile(png);
});
afterAll(() => rmSync(directory, { recursive: true, force: true }));

/** no encoder installed: a run whose arguments are fine stops at the missing gltfpack */
function run(...args: string[]): string {
  const result = spawnSync(process.execPath, ['--import', 'tsx', 'tools/assets/ktx2-textures.ts', ...args], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, GLTFPACK: path.join(directory, 'no-gltfpack') },
  });
  expect(result.status).toBe(1);
  return result.stderr;
}

it('refuses a lone image without an output instead of writing ktx2 bytes over it', () => {
  const before = readFileSync(png);
  expect(run(png)).toContain('usage:');
  expect(readFileSync(png).equals(before)).toBe(true);
}, 30_000);

it('--uastc before the paths does not swallow the input', () => {
  expect(run('--uastc', png, path.join(directory, 'lightmap.ktx2'))).toContain('no-gltfpack');
}, 30_000);
