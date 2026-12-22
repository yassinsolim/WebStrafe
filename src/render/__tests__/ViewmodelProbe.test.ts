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
