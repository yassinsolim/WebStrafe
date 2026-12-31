// the built-in map list: fetched, parsed and defaulted like the browser reads
// it, with the failure cases a broken host or manifest gives
//
//   npm test
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadBuiltinManifest } from '../MapManifestService';
import type { MapManifest } from '../types';

const entry = { id: 'grove', name: 'The Grove', author: 'a', source: 's', license: 'l', scenePath: 'scene.glb', metaPath: 'meta.json' };

function stubFetch(payload: unknown, ok = true, status = 200, statusText = 'OK'): void {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(payload), { status: ok ? 200 : status, statusText })));
}

afterEach(() => vi.unstubAllGlobals());

describe('loadBuiltinManifest', () => {
  it('returns the maps the manifest lists, in order', async () => {
    stubFetch({ maps: [entry, { ...entry, id: 'other' }] });
    expect(await loadBuiltinManifest()).toEqual([entry, { ...entry, id: 'other' }]);
  });

  it('a manifest without maps is an empty board, not an error', async () => {
    stubFetch({});
    expect(await loadBuiltinManifest()).toEqual([]);
  });

  it('a missing manifest is a thrown failure, not a silent empty board', async () => {
    stubFetch({}, false, 404, 'Not Found');
    await expect(loadBuiltinManifest()).rejects.toThrow('Failed to load map manifest: 404 Not Found');
  });

  it('asks /maps/manifest.json from the site root only', async () => {
    stubFetch({ maps: [] });
    await loadBuiltinManifest();
    expect(vi.mocked(fetch).mock.calls[0][0]).toBe('/maps/manifest.json');
  });
});
