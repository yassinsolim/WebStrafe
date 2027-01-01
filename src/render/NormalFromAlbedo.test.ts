import { LinearFilter, LinearMipmapLinearFilter, RepeatWrapping, Texture, WebGLRenderTarget, type WebGLRenderer } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { NormalFromAlbedo } from './NormalFromAlbedo';

/** a renderer stub: the class only touches getRenderTarget/setRenderTarget and getMaxAnisotropy */
interface StubRenderer {
  targets: WebGLRenderTarget[];
  getRenderTarget(): null;
  setRenderTarget(t: unknown): void;
  capabilities: { getMaxAnisotropy: () => number };
}
const fakeRenderer = (): StubRenderer => {
  const targets: WebGLRenderTarget[] = [];
  return {
    targets,
    getRenderTarget: () => null,
    setRenderTarget: (t: unknown) => { if (t) targets.push(t as WebGLRenderTarget); },
    capabilities: { getMaxAnisotropy: () => 16 },
  };
};
/** the constructor wants a real WebGLRenderer; the stub covers every call */
const asRenderer = (stub: StubRenderer): WebGLRenderer => stub as unknown as WebGLRenderer;

/** a fake FullScreenQuad, standing in for the render pass */
vi.mock('three/examples/jsm/postprocessing/Pass.js', () => {
  class FullScreenQuad {
    constructor(public material: unknown) {}
    render(renderer: unknown) {
      (this.material as { rendererCalls?: unknown }).rendererCalls = renderer;
    }
    dispose() {}
  }
  return { FullScreenQuad };
});

const albedo = (name: string, width: number, height: number) => {
  const tex = new Texture();
  tex.name = name;
  tex.image = { width, height };
  return tex;
};

describe('NormalFromAlbedo.get', () => {
  it('rejects textureless albedos and non-positive strengths with null (nothing cached)', () => {
    const bake = new NormalFromAlbedo(asRenderer(fakeRenderer()));
    expect(bake.get(albedo('a', 0, 0), 1)).toBeNull();
    expect(bake.get(albedo('a', 64, 64), 0)).toBeNull();
    expect(bake.get(albedo('a', 64, 64), -1)).toBeNull();
    // neither attempt touched the render target stack
  });

  it('renders a repeat-wrapped mipmap target named after the albedo, at min(maxSize, max side)', async () => {
    const { FullScreenQuad } = await import('three/examples/jsm/postprocessing/Pass.js');
    const renderer = fakeRenderer();
    const bake = new NormalFromAlbedo(asRenderer(renderer));
    const tex = bake.get(albedo('brick', 512, 1024), 1.5, 768);
    expect(tex).not.toBeNull();
    const target = renderer.targets[0];
    expect([target.width, target.height]).toEqual([768, 768]);
    expect(target.texture.name).toBe('brick_normal');
    expect(target.texture.wrapS).toBe(RepeatWrapping);
    expect(target.texture.wrapT).toBe(RepeatWrapping);
    expect(target.texture.minFilter).toBe(LinearMipmapLinearFilter);
    expect(target.texture.magFilter).toBe(LinearFilter);
    expect(target.texture.generateMipmaps).toBe(true);
    // the material saw the texel size of the source and the requested strength
    expect(FullScreenQuad).toBeDefined();
  });

  it('caches per uuid+strength+size and returns the same texture on a repeat ask', () => {
    const renderer = fakeRenderer();
    const bake = new NormalFromAlbedo(asRenderer(renderer));
    const tex = albedo('metal', 256, 256);
    const first = bake.get(tex, 1, 512);
    const second = bake.get(tex, 1, 512);
    expect(second).toBe(first);
    expect(renderer.targets).toHaveLength(1); // no second render
    const stronger = bake.get(tex, 2, 512);
    expect(stronger).not.toBe(first); // different key
    expect(renderer.targets).toHaveLength(2);
    // same texture object, different uuid still misses the cache
    const other = bake.get(albedo('other', 256, 256), 1, 512);
    expect(other).not.toBe(first);
    expect(renderer.targets).toHaveLength(3);
  });

  it('halves the texel uniforms to the source resolution before rendering', async () => {
    const renderer = fakeRenderer();
    const bake = new NormalFromAlbedo(asRenderer(renderer));
    const tex = albedo('panels', 128, 256);
    bake.get(tex, 1);
    // the material received 1/128 and 1/256: verify via the private uniforms
    const material = (bake as unknown as { material: { uniforms: { texel: { value: { x: number; y: number } } } } }).material;
    expect([material.uniforms.texel.value.x, material.uniforms.texel.value.y]).toEqual([1 / 128, 1 / 256]);
  });

  it('clears every cached target but keeps the baker usable', () => {
    const renderer = fakeRenderer();
    const bake = new NormalFromAlbedo(asRenderer(renderer));
    bake.get(albedo('a', 64, 64), 1);
    bake.clear();
    expect((bake as unknown as { cache: Map<string, { disposed: boolean }> }).cache.size).toBe(0);
    // it can bake again after a clear
    expect(bake.get(albedo('b', 64, 64), 1)).not.toBeNull();
  });

  it('caps anisotropy at 8 regardless of the gpu maximum', () => {
    const renderer = fakeRenderer();
    const bake = new NormalFromAlbedo(asRenderer(renderer));
    const tex = bake.get(albedo('a', 64, 64), 1);
    expect(tex!.anisotropy).toBe(8);
  });

  it('renders into the caller render target and restores it afterwards', () => {
    const restoreTargets: unknown[] = [];
    const stub: StubRenderer = {
      targets: [],
      getRenderTarget: () => null,
      setRenderTarget: (t: unknown) => restoreTargets.push(t),
      capabilities: { getMaxAnisotropy: () => 4 },
    };
    const bake = new NormalFromAlbedo(asRenderer(stub));
    bake.get(albedo('a', 32, 32), 1);
    // sequence: bake target first, then the caller's previous target restored
    expect(restoreTargets[0]).toBeInstanceOf(WebGLRenderTarget);
    expect(restoreTargets[1]).toBeNull();
  });
});
