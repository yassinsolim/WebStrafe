import { ShaderChunk, ShaderLib, SphericalHarmonics3, Vector3, type WebGLProgramParametersWithUniforms } from 'three';
import { describe, expect, it } from 'vitest';
import { SH9Sample } from '../../world/sh9Probes';
import { BounceUniforms, bounceOverCapture, patchBounce } from '../bounceLight';

function sampleOf(value: number): SH9Sample {
  const sample = new SH9Sample();
  for (let i = 0; i < 27; i += 1) sample.coefficients[i] = i < 3 ? value : value * 0.1 * ((i % 5) - 2);
  return sample;
}

const captured = new SphericalHarmonics3();
captured.coefficients.forEach((c, i) => c.set(0.9, 1, 1.2).multiplyScalar(i === 0 ? 1 : 0.2 * ((i % 3) - 1)));

describe('bounceOverCapture', () => {
  it('adds up to the baked light, whatever the capture holds', () => {
    for (const value of [0.02, 0.8, 6]) {
      const light = sampleOf(value);
      const wanted = light.toLightProbe(new SphericalHarmonics3());
      const probe = new SphericalHarmonics3();
      const share = bounceOverCapture(light, captured, 0.7, probe);
      for (const normal of [new Vector3(0, 1, 0), new Vector3(-0.6, 0, 0.8), new Vector3(0, -1, 0)]) {
        const total = probe.getIrradianceAt(normal, new Vector3())
          .addScaledVector(captured.getIrradianceAt(normal, new Vector3()), 0.7 * share);
        expect(total.distanceTo(wanted.getIrradianceAt(normal, new Vector3()))).toBeLessThan(1e-5);
      }
    }
  });

  it('dims reflections in the dark without losing them, and caps them in the open', () => {
    const probe = new SphericalHarmonics3();
    const dark = bounceOverCapture(sampleOf(0.0001), captured, 1, probe);
    const open = bounceOverCapture(sampleOf(100), captured, 1, probe);
    expect(dark).toBeGreaterThan(0);
    expect(dark).toBeLessThan(0.1);
    expect(open).toBe(1.5);
  });
});

describe('patchBounce', () => {
  it('finds its place in the shaders of this version of three', () => {
    const shader = {
      uniforms: {},
      fragmentShader: ShaderLib.physical.fragmentShader,
    } as WebGLProgramParametersWithUniforms;
    patchBounce(shader, new BounceUniforms());
    expect(shader.fragmentShader).toContain('uniform vec3 uBounceSh[ 9 ];');
    // the sun is masked where three has its colour, before it is used
    const masked = shader.fragmentShader.indexOf('directLight.color *= mix( 1.0, uBounce.x, uBounce.y )');
    expect(masked).toBeGreaterThan(-1);
    expect(shader.fragmentShader.indexOf('RE_Direct( directLight', masked)).toBeGreaterThan(masked);
    expect(shader.fragmentShader).toContain('iblIrradiance = wsLocal');
    // the names it writes to
    expect(ShaderChunk.lights_fragment_begin).toContain('vec3 iblIrradiance');
    expect(ShaderChunk.lights_fragment_begin).toContain('vec3 radiance');
  });
});
