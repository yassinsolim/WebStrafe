import { Color, Texture, Vector3, type WebGLProgramParametersWithUniforms, type WebGLRenderer } from 'three';
import { describe, expect, it } from 'vitest';
import { TEAM_LIGHT, TEAM_GLOW_STRENGTH, WORLD_TEAM_LIGHT } from './catalog';
import { SkinMaterial } from './skinMaterial';
import type { SkinAsset } from './skins';
import type { CharacterLook } from './look';

/** onBeforeCompile only reads the renderer to tag the uniforms object */
class StubRenderer { getContext(): string | null { return null; } }

const TEXTURES = { color: new Texture(), data: new Texture(), normal: null, mask: null };
const asset = (id: 'drifter'): SkinAsset => ({
  id, parts: [], geometries: [], joints: [], anchors: [], textures: { ...TEXTURES },
});

const look = (over: Partial<CharacterLook> = {}): CharacterLook => ({
  skin: 'kit', helmet: 'none', arms: 'none', chest: 'none', legs: 'none',
  classItem: 'none', primary: '#ff0000', secondary: '#00ff00', accent: '#0000ff',
  finish: 'satin', emblem: 'none', tag: '', watch: true, ...over,
}) as CharacterLook;

describe('SkinMaterial', () => {
  it('carries the name and cache key, with a normal-map variant', () => {
    const material = new SkinMaterial();
    expect(material.name).toBe('SkinMaterial');
    expect(material.customProgramCacheKey()).toBe('skin-v2');
    material.normalMap = new Texture(); // any texture flips the key
    expect(material.customProgramCacheKey()).toBe('skin-v2-n');
  });

  it('wires the skin textures and native luminance into the shader uniforms', () => {
    const material = new SkinMaterial();
    material.setSkin(asset('drifter'));
    expect(material.normalMap).toBeNull(); // the fixture has no normal texture
    const uniforms = {} as unknown as Record<string, { value: unknown }>;
    // uniforms are assigned in onBeforeCompile: poke the private patch through the hook
    material.onBeforeCompile({ uniforms, fragmentShader: '', vertexShader: '' } as unknown as WebGLProgramParametersWithUniforms, new StubRenderer() as unknown as WebGLRenderer);
    expect(uniforms.uSkinMask.value).toBeNull();
    const native = (material as unknown as { nativeLum: { value: Vector3 } }).nativeLum;
    expect(native.value.x).toBeCloseTo(0.07604, 4); // the drifter atlas' measured luminance
    expect(material.roughnessMap).not.toBeNull();
  });

  it('paints the look colours and leaves the native colours untouched', () => {
    const material = new SkinMaterial();
    material.applyLook(look({ skin: 'drifter', primary: '#504f35', secondary: '#102030', accent: '#000000' }), 'terrorist', 'aces');
    const paint = (material as unknown as { paint: { value: Vector3[] } }).paint.value;
    const on = (material as unknown as { paintOn: { value: Vector3 } }).paintOn.value;
    expect(on.x).toBe(0); // the drifter's own olive jacket keeps the art
    expect(on.y).toBe(1); // the repainted chest rig follows the look
    expect(on.z).toBe(1); // the recolored cargo trousers too
    const c = new Color('#102030');
    expect(paint[1].x).toBe(c.r);
    expect(paint[1].y).toBe(c.g);
    expect(paint[1].z).toBe(c.b);
    // the aces stage glows with the shared menu team light at its strength
    const glow = (material as unknown as { glow: { value: Color } }).glow.value;
    expect(glow.getHex()).toBe(new Color(TEAM_LIGHT.terrorist).multiplyScalar(TEAM_GLOW_STRENGTH).getHex());
  });

  it('the world stage uses the deeper orange light, not the menu one', () => {
    const material = new SkinMaterial();
    material.applyLook(look(), 'terrorist', 'grade');
    const glow = (material as unknown as { glow: { value: Color } }).glow.value;
    expect(glow.getHex()).toBe(new Color(WORLD_TEAM_LIGHT.terrorist.color).multiplyScalar(WORLD_TEAM_LIGHT.terrorist.strength).getHex());
  });

  it('the metallic finish hardens the paint, the matte finish softens it, satin keeps the art', () => {
    const material = new SkinMaterial();
    const finishOf = (m: SkinMaterial) => (m as unknown as { finish: { value: { x: number; y: number } } }).finish.value;
    material.applyLook(look({ finish: 'metallic' }), 'terrorist', 'aces');
    expect(finishOf(material).x).toBe(0.75);
    expect(finishOf(material).y).toBeCloseTo(0.9, 5); // painted zones turn metal
    material.applyLook(look({ finish: 'matte' }), 'terrorist', 'aces');
    expect(finishOf(material).x).toBe(1.3);
    expect(finishOf(material).y).toBeCloseTo(0.1, 5); // rough paint, no metal
    material.applyLook(look({ finish: 'satin' }), 'terrorist', 'aces');
    expect(finishOf(material).x).toBe(1);
    expect(finishOf(material).y).toBeLessThan(0); // -1 keeps the art's metalness
    // an unknown finish falls back to satin's numbers
    material.applyLook(look({ finish: 'holo' as 'satin' }), 'terrorist', 'aces');
    expect(finishOf(material).x).toBe(1);
  });

  it('the matte floor clamps to 0.95', () => {
    const material = new SkinMaterial();
    material.setMatte(5);
    expect((material as unknown as { matte: { value: number } }).matte.value).toBe(0.95);
    material.setMatte(-1);
    expect((material as unknown as { matte: { value: number } }).matte.value).toBe(0);
  });

  it('the patched fragment shader mixes paint per channel and lights the glow', () => {
    const material = new SkinMaterial();
    const shader = {
      uniforms: {} as Record<string, unknown>,
      fragmentShader: `void main() {
#include <common>
#include <map_fragment>
#include <roughnessmap_fragment>
#include <metalnessmap_fragment>
#include <emissivemap_fragment>
}`,
      vertexShader: '',
    } as unknown as WebGLProgramParametersWithUniforms;
    material.onBeforeCompile(shader, new StubRenderer() as unknown as WebGLRenderer);
    const code = shader.fragmentShader;
    expect(code).toContain('uniform sampler2D uSkinMask;');
    expect(code).toContain('uniform vec3 uPaint[3];');
    expect(code).toContain('uniform vec2 uFinish;');
    // every standard fragment hook got its skin patch
    expect(code).toContain('diffuseColor.rgb = mix(diffuseColor.rgb, uPaint[0] * skinShade.x, skinMix.r);');
    expect(code).toContain('roughnessFactor = mix(roughnessFactor, clamp(roughnessFactor * uFinish.x');
    expect(code).toContain('if (uFinish.y >= 0.0) metalnessFactor');
    expect(code).toContain('totalEmissiveRadiance += uGlow');
    // the uniforms now point at the material's own values
    expect(shader.uniforms.uPaint).toBeDefined();
    expect(shader.uniforms.uMatte).toBeDefined();
  });
});
