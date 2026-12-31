import {
  DirectionalLight, Mesh, MeshStandardMaterial, PerspectiveCamera, Scene, Sprite, Vector3, WebGLRenderTarget,
  type Material, type ShaderMaterial, type WebGLRenderer,
} from 'three';
import { describe, expect, it, vi } from 'vitest';
import { CombatEffects } from '../../combat/CombatEffects';
import { RenderPipeline } from '../RenderPipeline';
import { QUALITY_PRESETS } from '../quality';

/** records what each compile saw, since the scene is only dressed for the call itself */
function fakeRenderer(compile: () => Promise<unknown> = async () => new Set()) {
  let target: WebGLRenderTarget | null = null;
  const seen: Array<{ target: WebGLRenderTarget | null; materials: Material[] }> = [];
  const renderer = {
    getRenderTarget: () => target,
    setRenderTarget: (next: WebGLRenderTarget | null) => { target = next; },
    compileAsync: (scene: Scene) => {
      const materials: Material[] = [];
      scene.traverse((node) => {
        if (node instanceof Mesh || node instanceof Sprite) materials.push(...[node.material].flat());
      });
      seen.push({ target, materials });
      return compile();
    },
  } as unknown as WebGLRenderer;
  return { renderer, seen };
}

describe('shader warm-up ownership', () => {
  it('prepares the low composite without changing the active preset', async () => {
    const compileAsync = vi.fn(async (scene: Scene) => {
      const material = (scene.children[0] as Mesh).material as ShaderMaterial;
      expect(material.defines).not.toHaveProperty('USE_BLOOM');
      expect(material.defines).not.toHaveProperty('USE_AO');
      return new Set();
    });
    const pipeline = new RenderPipeline({ compileAsync } as unknown as WebGLRenderer);
    pipeline.setPreset(QUALITY_PRESETS.medium);
    await pipeline.warmUpComposite(QUALITY_PRESETS.low);
    expect(pipeline.getPreset()).toBe(QUALITY_PRESETS.medium);
    const material = (compileAsync.mock.calls[0][0].children[0] as Mesh).material as ShaderMaterial;
    expect(material.defines).toHaveProperty('USE_BLOOM');
    pipeline.dispose();
  });

  it('retains independent materials and their shader customizations until cleared', async () => {
    const { renderer, seen } = fakeRenderer();
    const pipeline = new RenderPipeline(renderer);
    const scene = new Scene();
    const material = new MeshStandardMaterial();
    material.onBeforeCompile = vi.fn();
    material.customProgramCacheKey = () => 'custom-knife-shader';
    scene.add(new Mesh(undefined, material), new Mesh(undefined, material));
    scene.add(new DirectionalLight());
    const camera = new PerspectiveCamera();
    await pipeline.warmUp(scene, camera);
    const [copy, second] = seen[0].materials;
    expect(copy).not.toBe(material);
    expect(copy).toBe(second);
    expect(copy.onBeforeCompile).toBe(material.onBeforeCompile);
    expect(copy.customProgramCacheKey()).toBe('custom-knife-shader');
    const dispose = vi.spyOn(copy, 'dispose');
    material.dispose();
    expect(dispose).not.toHaveBeenCalled();
    pipeline.clearWarmup();
    expect(dispose).toHaveBeenCalledOnce();
    pipeline.dispose();
    expect(dispose).toHaveBeenCalledOnce();
  });

  it('does not retain a compile that finishes after the map changed', async () => {
    let finish!: () => void;
    const { renderer, seen } = fakeRenderer(() => new Promise<void>((resolve) => { finish = resolve; }));
    const pipeline = new RenderPipeline(renderer);
    const scene = new Scene();
    scene.add(new Mesh(undefined, new MeshStandardMaterial()));
    const pending = pipeline.warmUp(scene, new PerspectiveCamera());
    const dispose = vi.spyOn(seen[0].materials[0], 'dispose');
    pipeline.clearWarmup();
    finish();
    await pending;
    expect(dispose).toHaveBeenCalledOnce();
    pipeline.dispose();
    expect(dispose).toHaveBeenCalledOnce();
  });

  it('compiles for the hdr target the scene is drawn into, not for the canvas', async () => {
    const { renderer, seen } = fakeRenderer();
    const pipeline = new RenderPipeline(renderer);
    pipeline.setPreset(QUALITY_PRESETS.high);
    await pipeline.warmUp(new Scene(), new PerspectiveCamera());
    expect(seen[0].target).toBeInstanceOf(WebGLRenderTarget);
    expect(renderer.getRenderTarget()).toBeNull();
    pipeline.dispose();
  });

  it('gives the scene its own materials back before the compile finishes, and after a failed one', async () => {
    const scene = new Scene();
    const mesh = new Mesh(undefined, [new MeshStandardMaterial(), new MeshStandardMaterial()]);
    const sprite = new Sprite();
    scene.add(mesh, sprite);
    const own = [mesh.material, sprite.material];
    const extra = new Mesh(undefined, new MeshStandardMaterial());

    let finish!: () => void;
    const { renderer, seen } = fakeRenderer(() => new Promise<void>((resolve) => { finish = resolve; }));
    const pipeline = new RenderPipeline(renderer);
    const pending = pipeline.warmUp(scene, new PerspectiveCamera(), [extra]);
    expect(seen[0].materials).toHaveLength(4);
    expect(seen[0].materials).not.toContain(sprite.material);
    expect([mesh.material, sprite.material]).toEqual(own);
    expect(scene.children).toEqual([mesh, sprite]);
    finish();
    await pending;
    pipeline.dispose();

    const failing = fakeRenderer(() => { throw new Error('context lost'); });
    const broken = new RenderPipeline(failing.renderer);
    await expect(broken.warmUp(scene, new PerspectiveCamera(), [extra])).rejects.toThrow('context lost');
    expect(mesh.material).toBe(own[0]);
    expect(sprite.material).toBe(own[1]);
    expect(scene.children).toEqual([mesh, sprite]);
    expect(failing.renderer.getRenderTarget()).toBeNull();
    broken.dispose();
  });

  it('warms up while a shot is still on screen', async () => {
    const scene = new Scene();
    const effects = new CombatEffects(scene, null, { impactEffects: true });
    effects.spawnShot({
      weaponId: 'awp', from: new Vector3(0, 1, 0), to: new Vector3(0, 1, -12), impactNormal: new Vector3(0, 0, 1), impactKind: 'world', nowMs: 0,
    });
    const { renderer, seen } = fakeRenderer();
    const pipeline = new RenderPipeline(renderer);
    await pipeline.warmUp(scene, new PerspectiveCamera());
    expect(seen[0].materials.length).toBeGreaterThan(4);
    effects.dispose();
    pipeline.dispose();
  });
});