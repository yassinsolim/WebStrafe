import { DataTexture, LinearFilter, LinearMipmapLinearFilter, RGBAFormat, RepeatWrapping, UnsignedByteType } from 'three';

export const RIPPLE_SIZE = 256;
/** slope that a channel at its limit stands for */
export const RIPPLE_MAX_SLOPE = 0.7;
const WAVES = 44;
const RMS_SLOPE = 0.17;

/** seeded so the sea looks the same in every session and screenshot */
function sequence(seed: number): () => number {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

/**
 * a tile of wind waves: rg is the slope along x and z, b the height. every wave
 * runs a whole number of times across the tile, so it repeats without a seam. the
 * mips average the slopes, far water flattens out by itself instead of sparkling.
 */
export function createRippleTexture(): DataTexture {
  const size = RIPPLE_SIZE;
  const random = sequence(20261226);
  const sine = Float32Array.from({ length: size }, (_, i) => Math.sin((i / size) * Math.PI * 2));
  const slopeX = new Float32Array(size * size);
  const slopeZ = new Float32Array(size * size);
  const height = new Float32Array(size * size);
  for (let wave = 0; wave < WAVES; wave += 1) {
    const length = 3 * 14 ** (wave / (WAVES - 1));
    // most waves run with the wind along x, the short ones scatter further
    const angle = (random() + random() - 1) * (0.9 + (0.9 * wave) / WAVES);
    const kx = Math.round(Math.cos(angle) * length);
    const kz = Math.round(Math.sin(angle) * length);
    const k = Math.hypot(kx, kz);
    const amplitude = k ** -1.25;
    const phase = Math.floor(random() * size);
    for (let z = 0, at = 0; z < size; z += 1) {
      for (let x = 0; x < size; x += 1, at += 1) {
        const turn = kx * x + kz * z + phase;
        const along = amplitude * sine[(turn + size / 4) & (size - 1)];
        slopeX[at] += along * kx;
        slopeZ[at] += along * kz;
        height[at] += amplitude * sine[turn & (size - 1)];
      }
    }
  }
  let sum = 0;
  let top = 0;
  for (let i = 0; i < height.length; i += 1) {
    sum += slopeX[i] ** 2 + slopeZ[i] ** 2;
    top = Math.max(top, Math.abs(height[i]));
  }
  const gain = (RMS_SLOPE / Math.sqrt(sum / height.length)) / RIPPLE_MAX_SLOPE;
  // clamped by the array, a wave never folds over
  const data = new Uint8ClampedArray(size * size * 4);
  for (let i = 0; i < height.length; i += 1) {
    data[i * 4] = 127.5 + 127.5 * slopeX[i] * gain;
    data[i * 4 + 1] = 127.5 + 127.5 * slopeZ[i] * gain;
    data[i * 4 + 2] = 127.5 + (127.5 * height[i]) / top;
    data[i * 4 + 3] = 255;
  }
  const texture = new DataTexture(new Uint8Array(data.buffer), size, size, RGBAFormat, UnsignedByteType);
  texture.name = 'WaterRipples';
  texture.wrapS = RepeatWrapping;
  texture.wrapT = RepeatWrapping;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  // water is nearly always seen at a grazing angle
  texture.anisotropy = 8;
  texture.needsUpdate = true;
  return texture;
}
