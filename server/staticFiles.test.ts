import { promises as fs } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { StaticFiles } from './staticFiles';

const SCRIPT = 'export const surf = 1;\n'.repeat(400);
const MODEL = Buffer.from('{"accessors":[]}'.repeat(300));
const TEXTURE = Buffer.alloc(4096, 7);

let root = '';
let server: http.Server;
let port = 0;

interface Answer {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
}

/** raw http: fetch would undo the content encoding and hide the headers under test */
function request(url: string, headers: http.OutgoingHttpHeaders = {}, method = 'GET'): Promise<Answer> {
  return new Promise((resolve, reject) => {
    http.request({ port, path: url, headers, method, agent: false }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }));
    }).on('error', reject).end();
  });
}

beforeAll(async () => {
  const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'webstrafe-static-'));
  root = path.join(parent, 'dist');
  await fs.mkdir(path.join(root, 'assets'), { recursive: true });
  await fs.mkdir(path.join(root, 'maps'));
  await Promise.all([
    fs.writeFile(path.join(parent, 'secret.txt'), 'secret'),
    fs.writeFile(path.join(root, 'index.html'), '<!doctype html><title>app</title>'),
    fs.writeFile(path.join(root, 'assets', 'index-abc123.js'), SCRIPT),
    fs.writeFile(path.join(root, 'maps', 'manifest.json'), '{}'),
    fs.writeFile(path.join(root, 'model.glb'), MODEL),
    fs.writeFile(path.join(root, 'texture.webp'), TEXTURE),
  ]);
  const files = new StaticFiles(root);
  server = http.createServer((req, res) => {
    void files.serve(req, res, decodeURIComponent(req.url ?? '/')).then((refused) => {
      if (!refused) return;
      res.statusCode = refused.status;
      res.end(refused.error);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as AddressInfo).port;
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
  await fs.rm(path.dirname(root), { recursive: true, force: true });
});

describe('static files', () => {
  it('compresses what the browser accepts, with the sizes a progress bar needs', async () => {
    const br = await request('/model.glb', { 'accept-encoding': 'gzip, deflate, br' });
    expect(br.headers['content-encoding']).toBe('br');
    expect(brotliDecompressSync(br.body)).toEqual(MODEL);
    expect(Number(br.headers['content-length'])).toBe(br.body.byteLength);
    expect(Number(br.headers['x-decoded-length'])).toBe(MODEL.byteLength);
    expect(br.headers.vary).toBe('Accept-Encoding');

    const gzip = await request('/model.glb', { 'accept-encoding': 'gzip, br;q=0' });
    expect(gzip.headers['content-encoding']).toBe('gzip');
    expect(gunzipSync(gzip.body)).toEqual(MODEL);

    const plain = await request('/model.glb');
    expect(plain.headers['content-encoding']).toBeUndefined();
    expect(plain.headers.vary).toBe('Accept-Encoding');
    expect(plain.body).toEqual(MODEL);
  });

  it('sends compressed formats as they are', async () => {
    const answer = await request('/texture.webp', { 'accept-encoding': 'br' });
    expect(answer.headers['content-encoding']).toBeUndefined();
    expect(answer.headers['content-type']).toBe('image/webp');
    expect(Number(answer.headers['content-length'])).toBe(TEXTURE.byteLength);
  });

  it('keeps hashed files for good, assets for a while and the page never', async () => {
    const control = async (url: string) => (await request(url)).headers['cache-control'];
    expect(await control('/assets/index-abc123.js')).toBe('public, max-age=31536000, immutable');
    expect(await control('/model.glb')).toBe('public, max-age=3600');
    expect(await control('/maps/manifest.json')).toBe('no-cache');
    expect(await control('/')).toBe('no-cache');
  });

  it('answers 304 until the file changes', async () => {
    const first = await request('/texture.webp');
    const again = await request('/texture.webp', { 'if-none-match': first.headers.etag });
    expect(again.status).toBe(304);
    expect(again.body.byteLength).toBe(0);
    expect(again.headers['cache-control']).toBe('public, max-age=3600');

    const file = path.join(root, 'maps', 'changing.glb');
    await fs.writeFile(file, MODEL);
    const before = await request('/maps/changing.glb', { 'accept-encoding': 'br' });
    const next = Buffer.concat([MODEL, MODEL]);
    await fs.writeFile(file, next);
    const after = await request('/maps/changing.glb', { 'accept-encoding': 'br', 'if-none-match': before.headers.etag });
    expect(after.status).toBe(200);
    expect(brotliDecompressSync(after.body)).toEqual(next);
  });

  it('answers HEAD without a body', async () => {
    const answer = await request('/model.glb', { 'accept-encoding': 'br' }, 'HEAD');
    expect(answer.status).toBe(200);
    expect(Number(answer.headers['content-length'])).toBeGreaterThan(0);
    expect(answer.body.byteLength).toBe(0);
  });

  it('gives app routes the page, but a missing file a 404', async () => {
    const route = await request('/settings');
    expect(route.status).toBe(200);
    expect(route.headers['content-type']).toContain('text/html');
    expect((await request('/maps/gone.glb')).status).toBe(404);
  });

  it('stays inside its folder', async () => {
    expect((await request('/..%2Fsecret.txt')).status).toBe(403);
  });
});
