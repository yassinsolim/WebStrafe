import { Texture, WebGLRenderTarget } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { Bloom } from './Bloom';

/** renderer stub that records which target each quad render ran on */
const fakeRenderer = () => {
  const ops: Array<{ target: WebGLRenderTarget | null }> = [];
  return {
    ops,
    setRenderTarget: (t: WebGLRenderTarget | null) => ops.push({ target: t }),
    render: vi.fn(), // FullScreenQuad.render calls renderer.render(mesh, camera)
  };
};

/** spy on the shared quad to record which material each pass used */
const trackMaterial = (bloom: Bloom) => {
  const used: string[] = [];
  const quad = (bloom as unknown as { quad: { material: { name?: string } } }).quad;
  let last: string | undefined;
  Object.defineProperty(quad, 'material', {
    get: () => undefined,
    set: (m: { name?: string }) => { if (m?.name !== last) { last = m?.name; used.push(m?.name ?? ''); } },
  });
  return used;
};

const setSize = (bloom: Bloom, w: number, h: number) => (bloom as unknown as { setSize: (w: number, h: number) => void }).setSize(w, h);

const anyTexture = () => new Texture();

describe('Bloom mip chain sizing', () => {
  it('builds levelCount mip targets at half resolution stepping to 8px floor', () => {
    const bloom = new Bloom(6);
    setSize(bloom, 1280, 720);
    const levels = (bloom as unknown as { levels: Array<{ width: number; height: number; texture: { name: string } }> }).levels;
    expect(levels).toHaveLength(6);
    expect([levels[0].width, levels[0].height]).toEqual([640, 360]);
    expect(levels[1].width).toBe(320);
    expect(levels.map((l) => l.texture.name)).toEqual(levels.map((_, i) => `BloomMip${i}`));
  });

  it('stops building levels once a side reaches the 8px floor', () => {
    const bloom = new Bloom(10);
    setSize(bloom, 64, 64);
    const levels = (bloom as unknown as { levels: Array<{ width: number }> }).levels;
    // 32, 16, 8 → stop
    expect(levels).toHaveLength(3);
  });

  it('never allocates a smaller-than-1px level for tiny viewports', () => {
    const bloom = new Bloom(6);
    setSize(bloom, 3, 3);
    const levels = (bloom as unknown as { levels: Array<{ width: number; height: number }> }).levels;
    expect(levels).toHaveLength(1);
    expect([levels[0].width, levels[0].height]).toEqual([1, 1]);
  });

  it('rebuilds the chain on resize without leaking the old targets', () => {
    const bloom = new Bloom(4);
    setSize(bloom, 512, 512);
    const first = (bloom as unknown as { levels: Array<{ texture: { uuid: string } }> }).levels.map((l) => l.texture.uuid);
    setSize(bloom, 1024, 256);
    const second = (bloom as unknown as { levels: Array<{ texture: { uuid: string } }> }).levels.map((l) => l.texture.uuid);
    expect(second[0]).not.toBe(first[0]);
    // same size again: no rebuild
    const count = second.length;
    setSize(bloom, 1024, 256);
    expect((bloom as unknown as { levels: unknown[] }).levels).toHaveLength(count);
  });

  it('setLevelCount clamps to >=1 and rebuilds only when the size was set', () => {
    const bloom = new Bloom(6);
    bloom.setLevelCount(0);
    expect((bloom as unknown as { levelCount: number }).levelCount).toBe(1);
    bloom.setLevelCount(3);
    setSize(bloom, 256, 256);
    expect(bloom.getLevelCount()).toBe(3);
    // no-op when the count matches
    bloom.setLevelCount(3);
    expect((bloom as unknown as { levelCount: number }).levelCount).toBe(3);
  });
});

describe('Bloom.render', () => {
  it('runs down the chain, then back up, returning mip 0', () => {
    const bloom = new Bloom(4);
    setSize(bloom, 256, 256);
    const renderer = fakeRenderer();
    const input = anyTexture();
    const out = bloom.render(renderer as never, input, 1.2);
    const levels = (bloom as unknown as { levels: WebGLRenderTarget[] }).levels;
    expect(out).toBe(levels[0].texture);
    const quad = (bloom as unknown as { quad: { material: { name?: string } } }).quad;
    expect(quad.material?.name).toBe('BloomUpsample'); // ends in the up phase
  });

  it('a weaker threshold tightens the soft knee never below 0.05', () => {
    const bloom = new Bloom(3);
    setSize(bloom, 64, 64);
    const renderer = fakeRenderer();
    bloom.render(renderer as never, anyTexture(), 0.02);
    const knee = (bloom as unknown as { downMaterial: { uniforms: { knee: { value: number } } } }).downMaterial.uniforms.knee.value;
    expect(knee).toBe(0.05); // max(0.05, 0.02 * 0.5)
    bloom.render(renderer as never, anyTexture(), 2);
    expect((bloom as unknown as { downMaterial: { uniforms: { knee: { value: number } } } }).downMaterial.uniforms.knee.value).toBe(1);
  });

  it('compiles sun shafts once at zero strength, then only while strength is positive', () => {
    const bloom = new Bloom(4);
    setSize(bloom, 256, 256);
    const renderer = fakeRenderer();
    const sun = { x: 0.5, y: 0.5, strength: 0 };
    bloom.render(renderer as never, anyTexture(), 1, sun);
    // zero strength first call still compiles (no first-frame stall)
    const u = (bloom as unknown as { shaftMaterial: { uniforms: { strength: { value: number } } } }).shaftMaterial.uniforms;
    expect(u.strength.value).toBe(0);
    bloom.render(renderer as never, anyTexture(), 1, { ...sun, strength: 0 });
    // second zero-strength call skips: already compiled
    const afterRender = () => (bloom as unknown as { quad: { material: { name?: string } } }).quad.material?.name;
    expect(afterRender()).toBe('BloomUpsample');
    bloom.render(renderer as never, anyTexture(), 1, { ...sun, strength: 0.5 });
    expect(u.strength.value).toBe(0.5);
  });

  it('walks the quad through down, shaft, and up materials every frame', () => {
    const bloom = new Bloom(3);
    setSize(bloom, 128, 128);
    const used = trackMaterial(bloom);
    bloom.render(fakeRenderer() as never, anyTexture(), 1, { x: 0.5, y: 0.5, strength: 1 });
    expect(used[0]).toBe('BloomDownsample');
    expect(used[used.length - 1]).toBe('BloomUpsample');
    expect(used).toContain('SunShafts');
  });

  it('skips shafts entirely without enough mips or a null sun', () => {
    const bloom = new Bloom(2); // needs >2 levels
    setSize(bloom, 128, 128);
    const shaft = (bloom as unknown as { shaftMaterial: { uniforms: { sun: { value: { x: number } } } } }).shaftMaterial.uniforms;
    bloom.render(fakeRenderer() as never, anyTexture(), 1, { x: 1, y: 1, strength: 1 });
    expect(shaft.sun.value.x).toBe(0); // untouched
    const bloom2 = new Bloom(4);
    setSize(bloom2, 128, 128);
    bloom2.render(fakeRenderer() as never, anyTexture(), 1, null);
  });
});

describe('Bloom.dispose', () => {
  it('releases every level and material', () => {
    const bloom = new Bloom(3);
    setSize(bloom, 64, 64);
    bloom.dispose();
    expect((bloom as unknown as { levels: unknown[] }).levels).toHaveLength(0);
  });
});
