import { afterEach, describe, expect, it, vi } from 'vitest';
import { defaultLoadout, loadCosmeticsManifest } from './manifest';
import type { CosmeticsManifest } from './types';

const entry = (id: string, variantIds: string[]) => ({
  id,
  name: id,
  author: 'a',
  license: 'MIT',
  source: 'src',
  modelPath: `${id}.glb`,
  variants: variantIds.map((vid) => ({ id: vid, name: vid })),
});

const MANIFEST: CosmeticsManifest = {
  gloves: [entry('glove-a', ['ga1', 'ga2']), entry('glove-b', ['gb1'])],
  knives: [entry('knife-x', ['kx1']), entry('knife-y', ['ky1', 'ky2'])],
};

afterEach(() => vi.unstubAllGlobals());

describe('loadCosmeticsManifest', () => {
  it('parses the manifest from the public endpoint', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => MANIFEST })));
    await expect(loadCosmeticsManifest()).resolves.toEqual(MANIFEST);
    expect(fetch).toHaveBeenCalledWith('/cosmetics/manifest.json');
  });

  it('throws with the http status when the fetch fails', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 404, json: async () => ({}) })));
    await expect(loadCosmeticsManifest()).rejects.toThrow('Failed to load cosmetics manifest: 404');
  });
});

describe('defaultLoadout', () => {
  it('picks the first knife and glove with their first variants', () => {
    expect(defaultLoadout(MANIFEST)).toEqual({
      gloveId: 'glove-a',
      gloveVariantId: 'ga1',
      knifeId: 'knife-x',
      knifeVariantId: 'kx1',
    });
  });
});
