import {
  BoxGeometry, BufferGeometry, Color, Float32BufferAttribute, Group, Mesh, MeshBasicMaterial, PlaneGeometry, type WebGLRenderer,
} from 'three';
import { describe, expect, it, vi } from 'vitest';
import type { AerialHaze } from '../aerialHaze';
import { QUALITY_PRESETS } from '../quality';
import { RIPPLE_SIZE, createRippleTexture } from '../rippleTexture';
import { DEEP_WATER_M, renderShoreMap } from '../shoreMap';
import type { PanoramaUniforms } from '../skyMaterial';
import { buildWaterMaterial, createWaterUniforms, smoothNormals } from '../waterMaterials';

describe('ripples', () => {
  it('repeat without a seam and lean no way on average', () => {
    const data = createRippleTexture().image.data as Uint8Array;
    const at = (x: number, z: number, c: number): number => data[(z * RIPPLE_SIZE + x) * 4 + c];
    let inside = 0;
    let seam = 0;
    const sum = [0, 0];
    for (let i = 0; i < RIPPLE_SIZE; i += 1) {
      for (let c = 0; c < 3; c += 1) {
        seam = Math.max(seam, Math.abs(at(0, i, c) - at(RIPPLE_SIZE - 1, i, c)), Math.abs(at(i, 0, c) - at(i, RIPPLE_SIZE - 1, c)));
        for (let x = 1; x < RIPPLE_SIZE; x += 1) {
          inside = Math.max(inside, Math.abs(at(x, i, c) - at(x - 1, i, c)), Math.abs(at(i, x, c) - at(i, x - 1, c)));
          if (c < 2) sum[c] += at(x, i, c) - 127.5;
        }
      }
    }
    expect(seam).toBeLessThanOrEqual(inside);
    expect(Math.abs(sum[0] / RIPPLE_SIZE ** 2)).toBeLessThan(1.5);
    expect(Math.abs(sum[1] / RIPPLE_SIZE ** 2)).toBeLessThan(1.5);
  });
});

describe('water materials', () => {
  const haze = { uniforms: {} } as AerialHaze;
  const panorama = {} as PanoramaUniforms;

  it('leaves out the shore and the fine waves on low, for the same uniforms on every preset', () => {
    const water = createWaterUniforms();
    const levels = Object.values(QUALITY_PRESETS).map((preset) => preset.waterDetail);
    expect(levels[0]).toBe(0);
    expect(levels).toEqual([...levels].sort());
    const lakes = levels.map((detail) => buildWaterMaterial('water_lake', water, panorama, haze, detail)!);
    expect(lakes.map((lake) => lake.defines.WATER_DETAIL)).toEqual(levels);
    // a preset change only swaps the define, the clock and the sun stay shared
    for (const lake of lakes) expect(lake.uniforms.time).toBe(water.time);
    expect(buildWaterMaterial('stone', water, panorama, haze, 2)).toBeNull();
  });

  it('turns a river from flat to falling without steps', () => {
    // a flat piece and a wall that meet at y = 0, faceted like the exporter writes them
    const river = new BufferGeometry();
    river.setAttribute('position', new Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, 0, -1, 0], 3));
    river.setAttribute('normal', new Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 0, 1, 0, 0, 0, 1], 3));
    smoothNormals(river);
    const normal = river.getAttribute('normal');
    for (const i of [0, 1, 2, 3]) {
      expect(normal.getY(i)).toBeCloseTo(Math.SQRT1_2, 5);
      expect(normal.getZ(i)).toBeCloseTo(Math.SQRT1_2, 5);
    }
    expect(normal.getY(4)).toBe(1);
    expect(normal.getZ(5)).toBe(1);
  });
});

describe('renderShoreMap', () => {
  const renderer = () => ({
    shadowMap: { autoUpdate: true },
    getRenderTarget: () => null,
    getClearAlpha: () => 1,
    setClearAlpha: vi.fn(),
    setRenderTarget: vi.fn(),
    clear: vi.fn(),
    render: vi.fn(),
  });
  const named = (geometry: BufferGeometry, name: string): Mesh => {
    const material = new MeshBasicMaterial({ color: new Color() });
    material.name = name;
    return new Mesh(geometry, material);
  };

  it('takes the level from the water and the bed from the lowest land', () => {
    const lake = named(new PlaneGeometry(9000, 9000).rotateX(-Math.PI / 2).translate(0, -310, 0), 'water_lake');
    const far = named(new BoxGeometry(8000, 40, 8000).translate(0, -295, 0), 'terrain');
    const near = named(new BoxGeometry(1000, 200, 600, 9, 1, 9).translate(300, -200, 100), 'terrain');
    const gl = renderer();
    const shore = renderShoreMap(gl as unknown as WebGLRenderer, new Group().add(lake, far, near))!;
    expect(shore.level).toBeCloseTo(-310);
    expect(shore.bed).toBeCloseTo(5);
    // around the detailed land, not the horizon
    expect(shore.region.x + 0.5 / shore.region.z).toBeCloseTo(300);
    expect(shore.region.y + 0.5 / shore.region.w).toBeCloseTo(100);
    expect(1 / shore.region.z).toBeLessThan(4000);
    expect(gl.render).toHaveBeenCalledTimes(1);
    expect(gl.setRenderTarget).toHaveBeenLastCalledWith(null);
    expect(gl.shadowMap.autoUpdate).toBe(true);
  });

  it('never counts more than deep water, and skips maps without a shore', () => {
    const lake = named(new PlaneGeometry(100, 100).rotateX(-Math.PI / 2), 'water_lake');
    const land = named(new BoxGeometry(100, 900, 100), 'terrain');
    const gl = renderer();
    expect(renderShoreMap(gl as unknown as WebGLRenderer, new Group().add(lake.clone(), land.clone()))?.bed).toBe(DEEP_WATER_M);
    expect(renderShoreMap(gl as unknown as WebGLRenderer, new Group().add(lake))).toBeNull();
    expect(renderShoreMap(gl as unknown as WebGLRenderer, new Group().add(land))).toBeNull();
  });
});
