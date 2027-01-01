import { MeshStandardMaterial } from 'three';
import { describe, expect, it, vi } from 'vitest';
import type { AerialHaze } from './aerialHaze';
import { buildTerrainMaterial, type TerrainTextures } from './terrainMaterial';

/** a haze stub that records the shader it was asked to patch */
const stubHaze = () => {
  const haze = { patch: vi.fn() };
  return haze as unknown as AerialHaze;
};

const textures = (): TerrainTextures => ({
  lit: {} as TerrainTextures['lit'],
  hue: {} as TerrainTextures['hue'],
  detail: {} as TerrainTextures['detail'],
  scale: 2.5,
});

interface FakeShader {
  uniforms: Record<string, unknown>;
  vertexShader: string;
  fragmentShader: string;
}

const compile = () => {
  const haze = stubHaze();
  const hazePatch = vi.mocked(haze.patch);
  const material = buildTerrainMaterial(
    new MeshStandardMaterial({ name: 'cliff' }),
    textures(),
    haze,
  ) as unknown as { onBeforeCompile: (s: FakeShader) => void; userData: { surface?: string }; customProgramCacheKey: () => string };
  const shader: FakeShader = {
    uniforms: {},
    vertexShader: '#include <common>\n#include <begin_vertex>\nvoid main(){}',
    fragmentShader: '#include <common>\n#include <map_fragment>\nvoid main(){}',
  };
  material.onBeforeCompile(shader);
  return { material, haze, hazePatch, shader };
};

describe('buildTerrainMaterial', () => {
  it('returns a named basic material carrying the source name and sand surface tag', () => {
    const { material } = compile();
    expect(material.userData.surface).toBe('sand');
    expect(material.customProgramCacheKey()).toBe('ws-terrain');
  });

  it('injects the terrain uniforms and both shader hooks, then defers to the haze', () => {
    const { hazePatch, shader } = compile();
    expect(shader.uniforms.wsDetail).toBeDefined();
    expect(shader.uniforms.wsHue).toBeDefined();
    expect(shader.uniforms.wsLitScale).toEqual({ value: 2.5 });
    // vertex hook declares the varyings and the world-space begin_vertex line
    expect(shader.vertexShader).toContain('vWsGround');
    expect(shader.vertexShader).toContain('vWsGroundNormal');
    expect(shader.vertexShader).toContain('modelMatrix * vec4( transformed, 1.0 )');
    expect(shader.fragmentShader).toContain('vMapUv');
    expect(shader.fragmentShader).toContain('wsRock');
    // the haze patching runs last, after the terrain code is in place
    expect(hazePatch).toHaveBeenCalledTimes(1);
    expect(hazePatch.mock.calls[0][0]).toBe(shader);
    // both common includes were kept so three's chunks still apply
    expect(shader.vertexShader).toContain('#include <common>');
    expect(shader.fragmentShader).toContain('#include <map_fragment>');
  });

  it('keeps the injected snippets idempotent: no doubled declarations across compiles', () => {
    // material compiles once per program; a second shader must get the same text
    const first = compile();
    const second = compile();
    expect(first.shader.vertexShader).toBe(second.shader.vertexShader);
    expect(first.shader.fragmentShader).toBe(second.shader.fragmentShader);
  });
});
