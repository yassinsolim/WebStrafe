import { Scene, SphericalHarmonics3, Texture, Vector3, WebGLCoordinateSystem, type WebGLRenderer } from 'three';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const read = vi.hoisted(() => ({ settle: [] as ((sh: unknown) => void)[] }));
vi.mock('three', async (original) => {
  const three = await original<typeof import('three')>();
  class PMREMGenerator {
    fromCubemap() { return { texture: new Texture(), dispose() {} }; }
    dispose() {}
  }
  return { ...three, PMREMGenerator };
});
vi.mock('three/examples/jsm/lights/LightProbeGenerator.js', () => ({
  LightProbeGenerator: { fromCubeRenderTarget: () => new Promise((resolve) => { read.settle.push((sh) => resolve({ sh })); }) },
}));

import { ViewmodelProbe } from '../ViewmodelProbe';

const eye = new Vector3(0, 2, 5);

describe('ViewmodelProbe on a map with a light grid', () => {
  const render = vi.fn();
  let probe: ViewmodelProbe;
  beforeEach(() => {
    render.mockClear();
    read.settle.length = 0;
    probe = new ViewmodelProbe({
import { PerspectiveCamera, Scene, Vector3, WebGLCoordinateSystem, type WebGLRenderer } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { ViewmodelProbe } from '../ViewmodelProbe';

vi.mock('three', async (importOriginal) => ({
  ...(await importOriginal<typeof import('three')>()),
  // prefiltering needs a real gl context
  PMREMGenerator: class {
    fromCubemap() {
      return { texture: {}, dispose() {} };
    }
    dispose() {}
  },
}));

describe('ViewmodelProbe', () => {
  it('clears every cube face and leaves the renderer as it was', () => {
    const cleared: boolean[] = [];
    const renderer = {
      // the game clears by hand between its passes
      autoClear: false,
      coordinateSystem: WebGLCoordinateSystem,
      shadowMap: { autoUpdate: true },
      getRenderTarget: () => null,
      getActiveCubeFace: () => 0,
      getActiveMipmapLevel: () => 0,
      setRenderTarget: () => {},
      render,
    } as unknown as WebGLRenderer);
  });

  it('draws the world once, however far and long the player flies', async () => {
    const scene = new Scene();
    for (let i = 0; i < 200; i += 1) probe.captureOnce(scene, new Vector3(i * 3, 2, 5));
    expect(render).toHaveBeenCalledTimes(6);
    expect(probe.getTexture()).not.toBeNull();
    expect(probe.getLight()).toBeNull();
    const sh = new SphericalHarmonics3();
    read.settle[0](sh);
    await vi.waitFor(() => expect(probe.getLight()).toBe(sh));
  });

  it('drops light that comes back after the map changed', async () => {
    probe.captureOnce(new Scene(), eye);
    probe.reset();
    probe.captureOnce(new Scene(), new Vector3(100, 0, 0));
    const second = new SphericalHarmonics3();
    read.settle[0](new SphericalHarmonics3());
    await Promise.resolve();
    await Promise.resolve();
    expect(probe.getLight()).toBeNull();
    read.settle[1](second);
    await vi.waitFor(() => expect(probe.getLight()).toBe(second));
      render(_scene: Scene, camera: PerspectiveCamera) {
        expect(camera).toBeInstanceOf(PerspectiveCamera);
        cleared.push(this.autoClear);
      },
    };
    const probe = new ViewmodelProbe(renderer as unknown as WebGLRenderer);
    probe.update(new Scene(), new Vector3(), 0.016);

    expect(cleared).toEqual([true, true, true, true, true, true]);
    expect(renderer.autoClear).toBe(false);
    expect(renderer.shadowMap.autoUpdate).toBe(true);
    expect(probe.getTexture()).not.toBeNull();
  });
});
