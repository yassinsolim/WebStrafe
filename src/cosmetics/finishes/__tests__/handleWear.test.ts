import { describe, expect, it } from 'vitest';
import { ShaderLib } from 'three';
import { finishFragmentShader } from '../shaders';

interface Handle {
  /** colour, roughness and metalness factors of the original material */
  color: number;
  roughness: number;
  metalness: number;
  /** one texel of its maps, left out when it has no map */
  mapTexel?: number;
  roughnessTexel?: number;
  metalnessTexel?: number;
}

/**
 * Runs the handle branch of the finish shader for one colour channel. The branch
 * is plain arithmetic, so it only needs its glsl types and swizzles dropped.
 */
function paintedHandle(handle: Handle, worn: number): { albedo: number; rough: number; metal: number } {
  const shader = finishFragmentShader(ShaderLib.standard.fragmentShader, 'safari_mesh', 'paint', true);
  const start = shader.indexOf('#ifdef FINISH_HANDLE\n  // paint on a handle');
  const glsl = shader.slice(start, shader.indexOf('#else\n  float finSteelRough', start));
  expect(start).toBeGreaterThan(-1);
  const defines: Record<string, boolean> = {
    FINISH_HANDLE: true,
    USE_ROUGHNESSMAP: handle.roughnessTexel !== undefined,
    USE_METALNESSMAP: handle.metalnessTexel !== undefined,
  };
  const js = glsl
    .replace(/#ifdef (\w+)/g, (_, name: string) => `if (${defines[name] === true}) {`)
    .replace(/#endif/g, '}')
    .replace(/\bfloat (\w+) =/g, 'var $1 =')
    .replace(/vec3\(1\.0\)/g, '1.0')
    .replace(/texture2D\((\w+), \w+\)\.[gb]/g, '$1')
    .replace(/\.rgb\b/g, '.r');
  const run = new Function('mix', 'diffuseColor', 'finBase', 'finWear', 'finWorn', 'roughnessMap', 'metalnessMap', `
    var finAlbedo = 0.3, finRough = 0.78, finMetal = 0;
    ${js} }
    return { albedo: finAlbedo, rough: finRough, metal: finMetal };`);
  return run(
    (a: number, b: number, t: number) => a + (b - a) * t,
    // the finish material is white, so this is the map texel alone
    { r: handle.mapTexel ?? 1 },
    { r: handle.color, w: handle.roughness },
    { z: handle.metalness },
    worn,
    handle.roughnessTexel,
    handle.metalnessTexel,
  );
}

// the shipped knives leave every factor at 1 and keep the look in the maps
const SHIPPED: Handle = { color: 1, roughness: 1, metalness: 1, mapTexel: 0.02, roughnessTexel: 0.37, metalnessTexel: 0.01 };

describe('worn paint on a knife handle', () => {
  it('shows the textured handle underneath, not a white metal one', () => {
    const bare = paintedHandle(SHIPPED, 1);
    expect(bare.albedo).toBeCloseTo(0.02);
    expect(bare.rough).toBeCloseTo(0.37);
    expect(bare.metal).toBeCloseTo(0.01);
  });

  it('shows the plain colour of a handle without maps', () => {
    const bare = paintedHandle({ color: 0.12, roughness: 0.8, metalness: 0.05 }, 1);
    expect(bare.albedo).toBeCloseTo(0.12);
    expect(bare.rough).toBeCloseTo(0.8);
    expect(bare.metal).toBeCloseTo(0.05);
  });

  it('leaves unworn paint alone', () => {
    const painted = paintedHandle(SHIPPED, 0);
    expect(painted.albedo).toBeCloseTo(0.3 * 0.51);
    expect(painted.rough).toBeCloseTo(0.78);
    expect(painted.metal).toBe(0);
  });
});
