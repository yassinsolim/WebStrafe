import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { backgroundDownload } from '../../assets/download';
import { MapLoader } from '../MapLoader';
import type { MapManifestEntry } from '../types';

const PUBLIC_DIR = path.resolve(__dirname, '../../../public');

let entry: MapManifestEntry;
let fetches: string[] = [];
/** urls that never answer, like a player model on a dead link */
let silent: (url: string) => boolean = () => false;
let missing: (url: string) => boolean = () => false;

beforeEach(async () => {
  fetches = [];
  silent = () => false;
  missing = () => false;
  const manifest = JSON.parse(await readFile(path.join(PUBLIC_DIR, 'maps/manifest.json'), 'utf8')) as { maps: MapManifestEntry[] };
  const found = manifest.maps.find((map) => map.id === 'surf_prismline');
  if (!found) throw new Error('surf_prismline is not in the manifest');
  entry = found;
  vi.stubGlobal('fetch', async (url: string, { signal }: RequestInit) => {
    fetches.push(url);
    if (missing(url)) return new Response(null, { status: 404 });
    if (silent(url)) {
      return new Promise((_resolve, reject) => {
        signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
      });
    }
    return new Response(await readFile(path.join(PUBLIC_DIR, url)));
  });
});

afterEach(() => vi.unstubAllGlobals());

const count = (url: string) => fetches.filter((seen) => seen === url).length;

/** the download half of a map load; parsing textures needs a browser */
async function progressOf(loader: MapLoader, map = entry): Promise<{ last: { loaded: number; total: number }; error: unknown }> {
  let last = { loaded: 0, total: 0 };
  let downloaded = (): void => undefined;
  const done = new Promise<void>((resolve) => {
    downloaded = resolve;
  });
  let error: unknown = null;
  const load = loader.loadManifestEntry(map, {
    onStage: (stage) => {
      if (stage === 'Building collision') downloaded();
    },
    onDownload: (progress) => {
      last = progress;
    },
  }).catch((reason: unknown) => {
    error = reason;
  });
  await Promise.race([done, load]);
  return { last, error };
}

describe('map downloads', () => {
  it('finish while player models are still on their way', async () => {
    silent = (url) => url.startsWith('/characters/');
    void backgroundDownload('/characters/armor.glb');
    await vi.waitFor(() => expect(count('/characters/armor.glb')).toBe(1));
    const { last, error } = await progressOf(new MapLoader());
    expect(error).toBeNull();
    expect(last.total).toBeGreaterThan(1_000_000);
    expect(last.loaded).toBe(last.total);
  });

  it('take over what the menu already fetched', async () => {
    const loader = new MapLoader();
    await loader.prefetch(entry);
    await loader.prefetch(entry);
    const { last } = await progressOf(loader);
    expect(last.loaded).toBe(last.total);
    expect(count(entry.scenePath)).toBe(1);
    expect(count(entry.metaPath)).toBe(1);
  });

  it('try again after a prefetch that failed', async () => {
    const loader = new MapLoader();
    missing = (url) => url === entry.scenePath;
    await expect(loader.prefetch(entry)).rejects.toThrow('404');
    missing = () => false;
    const { error } = await progressOf(loader);
    expect(error).toBeNull();
    expect(count(entry.scenePath)).toBe(2);
  });

  it('do without a lightmap, but not without the scene', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    missing = (url) => url.endsWith('.ktx2');
    expect((await progressOf(new MapLoader())).error).toBeNull();
    missing = (url) => url === entry.scenePath;
    expect(String((await progressOf(new MapLoader())).error)).toContain('404');
    vi.restoreAllMocks();
  });
});
