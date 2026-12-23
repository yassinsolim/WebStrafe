import { Bone, CanvasTexture, Matrix4, Mesh, MeshStandardMaterial, Quaternion, Vector3 } from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { attachDecals } from '../decals';
import type { DecalAnchor } from '../library';
import { defaultLook } from '../look';

const ANCHOR: DecalAnchor = {
  set: 'test', kind: 'tag', bone: 'chest', position: new Vector3(), quaternion: new Quaternion(), size: 0.2,
};

/** a page whose callsign font arrives when `arrive()` is called */
function stubPage(alreadyLoaded = false) {
  let loaded = alreadyLoaded;
  let arrive!: () => void;
  const ready = new Promise<void>((resolve) => {
    arrive = () => { loaded = true; resolve(); };
  });
  /** the font each callsign on the canvas was drawn with */
  let drawn: string[] = [];
  const ctx = {
    save() {}, restore() {}, strokeText() {},
    clearRect() { drawn = []; },
    fillText() { drawn.push(loaded ? 'callsign font' : 'fallback'); },
  };
  vi.stubGlobal('OffscreenCanvas', class {
    constructor(readonly width: number, readonly height: number) {}
    getContext() { return ctx; }
  });
  vi.stubGlobal('document', { fonts: { check: () => loaded, load: () => ready } });
  return { arrive: async () => { arrive(); await ready; await Promise.resolve(); }, drawn: () => drawn };
}

function attach() {
  const bone = new Bone();
  const dispose = attachDecals([ANCHOR], { ...defaultLook(), emblem: 'none', tag: 'SURFER' },
    new Map([['chest', bone]]), new Map([['chest', new Matrix4()]]), 'test')!;
  const texture = ((bone.children[0] as Mesh).material as MeshStandardMaterial).map as CanvasTexture;
  return { dispose, texture };
}

afterEach(() => vi.unstubAllGlobals());

describe('callsign decal font', () => {
  it('redraws and re-uploads the callsign once its font has loaded', async () => {
    const page = stubPage();
    const { texture } = attach();
    expect(page.drawn()).toEqual(['fallback']);
    const uploaded = texture.version;
    await page.arrive();
    expect(page.drawn()).toEqual(['callsign font']);
    expect(texture.version).toBeGreaterThan(uploaded);
  });

  it('leaves a decal alone when it was removed before the font arrived', async () => {
    const page = stubPage();
    const { dispose, texture } = attach();
    dispose();
    const version = texture.version;
    await page.arrive();
    expect(texture.version).toBe(version);
  });
});
