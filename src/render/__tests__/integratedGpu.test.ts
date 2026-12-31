import { describe, expect, it } from 'vitest';
import { detectQuality } from '../quality';

describe('detectQuality', () => {
  it('does not take "Integrated" for a Tegra', () => {
    expect(detectQuality('ANGLE (AMD, AMD Radeon 780M Integrated Graphics Direct3D11)')).toBe('medium');
    expect(detectQuality('NVIDIA Tegra X1 (nvgpu)/integrated')).toBe('low');
    expect(detectQuality('ANGLE (NVIDIA Corporation, NVIDIA Tegra, OpenGL ES 3.2)')).toBe('low');
  });
});
