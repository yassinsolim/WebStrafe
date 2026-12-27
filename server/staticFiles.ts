import { createReadStream, promises as fs, type Stats } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import { brotliCompress, constants, gzip } from 'node:zlib';

const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ktx2': 'image/ktx2',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.wasm': 'application/wasm',
  '.mp3': 'audio/mpeg',
  '.woff2': 'font/woff2',
};

/** the rest is compressed already. glbs keep 5 to 60 % to gain even with meshopt inside */
const COMPRESSIBLE: Record<string, true> = {
  '.html': true,
  '.js': true,
  '.css': true,
  '.json': true,
  '.svg': true,
  '.glb': true,
  '.gltf': true,
  '.wasm': true,
  '.bin': true,
};
const MIN_COMPRESS_BYTES = 1024;
/** past this, higher levels take up to a second per file and save about 1 % */
const BROTLI_QUALITY = 7;

type Encoding = 'br' | 'gzip';

interface Compressed {
  etag: string;
  body: Promise<Buffer>;
}

/**
 * serves a build folder: compressed once per file version and kept in memory,
 * with the cache headers each kind of file can take. unknown paths without an
 * extension are app routes and get index.html.
 */
export class StaticFiles {
  private readonly root: string;
  private readonly compressed = new Map<string, Compressed>();

  constructor(root: string) {
    this.root = path.resolve(root);
  }

  /** writes the response, or returns the status and reason it can't be served with */
  async serve(req: IncomingMessage, res: ServerResponse, pathname: string): Promise<{ status: number; error: string } | null> {
    let filePath = path.resolve(this.root, `.${pathname}`);
    if (filePath !== this.root && !filePath.startsWith(this.root + path.sep)) {
      return { status: 403, error: 'Forbidden' };
    }
    let stat = await statFile(filePath);
    if (!stat) {
      // html in place of a missing model or script only fails later and less clearly
      if (path.extname(pathname) !== '') return { status: 404, error: 'Not found' };
      filePath = path.join(this.root, 'index.html');
      stat = await statFile(filePath);
      if (!stat) return { status: 404, error: 'Build output not found. Run "npm run build" first.' };
    }

    const extension = path.extname(filePath).toLowerCase();
    const etag = `W/"${stat.size.toString(36)}-${Math.trunc(stat.mtimeMs).toString(36)}"`;
    const compressible = COMPRESSIBLE[extension] === true && stat.size >= MIN_COMPRESS_BYTES;
    res.setHeader('Content-Type', CONTENT_TYPES[extension] ?? 'application/octet-stream');
    res.setHeader('Cache-Control', cacheControl(path.relative(this.root, filePath), extension));
    res.setHeader('ETag', etag);
    if (compressible) res.setHeader('Vary', 'Accept-Encoding');

    if (matches(req.headers['if-none-match'], etag)) {
      res.statusCode = 304;
      res.end();
      return null;
    }

    res.statusCode = 200;
    const encoding = compressible ? pickEncoding(req.headers['accept-encoding']) : null;
    if (encoding) {
      const body = await this.compress(filePath, etag, encoding);
      res.setHeader('Content-Encoding', encoding);
      res.setHeader('Content-Length', body.byteLength);
      // what a progress bar counts up to: the browser hands out decoded bytes
      res.setHeader('X-Decoded-Length', stat.size);
      res.end(req.method === 'HEAD' ? undefined : body);
      return null;
    }

    res.setHeader('Content-Length', stat.size);
    if (req.method === 'HEAD') {
      res.end();
      return null;
    }
    // a player leaving mid-download is not an error
    await pipeline(createReadStream(filePath), res).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ERR_STREAM_PREMATURE_CLOSE') throw error;
    });
    return null;
  }

  private compress(filePath: string, etag: string, encoding: Encoding): Promise<Buffer> {
    const key = `${encoding}:${filePath}`;
    const known = this.compressed.get(key);
    if (known?.etag === etag) return known.body;
    const body = fs.readFile(filePath).then((raw) => (encoding === 'br'
      ? promisify(brotliCompress)(raw, {
        params: { [constants.BROTLI_PARAM_QUALITY]: BROTLI_QUALITY, [constants.BROTLI_PARAM_SIZE_HINT]: raw.byteLength },
      })
      : promisify(gzip)(raw)));
    this.compressed.set(key, { etag, body });
    body.catch(() => {
      if (this.compressed.get(key)?.body === body) this.compressed.delete(key);
    });
    return body;
  }
}

function cacheControl(relativePath: string, extension: string): string {
  // vite puts a content hash in these names
  if (relativePath.split(path.sep)[0] === 'assets') return 'public, max-age=31536000, immutable';
  // the page and the manifests name everything else, so they have to be current
  if (extension === '.html' || extension === '.json') return 'no-cache';
  return 'public, max-age=3600';
}

function pickEncoding(header: string | string[] | undefined): Encoding | null {
  const accepted = new Map(String(header ?? '').split(',').map((entry) => {
    const [name, ...params] = entry.trim().toLowerCase().split(';');
    const q = params.map((param) => /^\s*q=([\d.]+)/.exec(param)?.[1]).find((value) => value !== undefined);
    return [name.trim(), q === undefined ? 1 : Number(q)] as const;
  }));
  if ((accepted.get('br') ?? 0) > 0) return 'br';
  return (accepted.get('gzip') ?? 0) > 0 ? 'gzip' : null;
}

function matches(header: string | undefined, etag: string): boolean {
  return header !== undefined && header.split(',').some((candidate) => candidate.trim().replace(/^(?!W\/)/, 'W/') === etag);
}

async function statFile(filePath: string): Promise<Stats | null> {
  try {
    const stat = await fs.stat(filePath);
    return stat.isFile() ? stat : null;
  } catch {
    return null;
  }
}
