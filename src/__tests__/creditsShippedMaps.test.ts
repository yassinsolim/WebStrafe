import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { CREDITS } from '../credits';
import type { MapManifestEntry } from '../world/types';

// the credits panel only adds manifest maps by other authors, ours must be in the registry
it('credits every map in the manifest', () => {
  const { maps } = JSON.parse(readFileSync('public/maps/manifest.json', 'utf8')) as { maps: MapManifestEntry[] };
  const credited = new Set(CREDITS.flatMap((entry) => entry.files ?? []));
  const missing = maps.map((map) => `public${map.scenePath}`).filter((file) => !credited.has(file));
  expect(missing).toEqual([]);
});
