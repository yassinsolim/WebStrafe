import type { Color, SphericalHarmonics3 } from 'three';

/**
 * baked light for things that move: `probes.bin` holds irradiance as nine spherical
 * harmonics per probe, on a few oriented grids. written by write_probes in
 * tools/blender/maps/probelib.py, little endian:
 *
 *   u32 magic 'WSP1', u32 volume count, u32 probe count
 *   per volume: f32[3] origin, f32[9] steps between probes along the three grid axes,
 *               u16[3] probe counts, u16 padding
 *   u16[3n] band 0 rgb (half float), u8[n] sun visibility, u8[n] validity,
 *   i8[24n] bands 1 and 2, each relative to band 0 of its channel
 *
 * the harmonics are of irradiance, already convolved with the cosine lobe, in the
 * units three adds to `irradiance`. they hold sky and bounce light, the sun is only
 * a visibility, exactly like the lightmaps.
 */
const MAGIC = 0x31505357;
const HEADER_BYTES = 12;
const VOLUME_BYTES = 56;
const PROBE_BYTES = 32;
/** what 127 stands for in the packed bands */
export const SH9_BAND_RANGE = 1.5;

/** the lobe's weight per coefficient, to turn irradiance back into radiance */
const COSINE_LOBE = [Math.PI, ...Array<number>(3).fill((2 * Math.PI) / 3), ...Array<number>(5).fill(Math.PI / 4)];

interface Point {
  x: number;
  y: number;
  z: number;
}

export interface SH9Volume {
  origin: readonly [number, number, number];
  /** world vectors from one probe to the next along each grid axis */
  steps: readonly number[];
  counts: readonly [number, number, number];
  /** index of its first probe, i runs fastest, then j, then k */
  first: number;
}

/** what a probe field returns for a place, reuse one per caller */
export class SH9Sample {
  /** rgb triples, l0m0, l1m-1, l1m0, l1m1, l2m-2 .. l2m2 in three's order */
  readonly coefficients = new Float32Array(27);
  /** share of the sun that reaches the place, 0 to 1 */
  sunVisibility = 1;

  /** irradiance on a surface with this unit normal, linear light */
  irradiance(normal: Point, target: Color): Color {
    const { x, y, z } = normal;
    const c = this.coefficients;
    const basis = [
      0.282095,
      0.488603 * y,
      0.488603 * z,
      0.488603 * x,
      1.092548 * x * y,
      1.092548 * y * z,
      0.315392 * (3 * z * z - 1),
      1.092548 * x * z,
      0.546274 * (x * x - y * y),
    ];
    let r = 0;
    let g = 0;
    let b = 0;
    for (let i = 0; i < 9; i += 1) {
      r += c[i * 3] * basis[i];
      g += c[i * 3 + 1] * basis[i];
      b += c[i * 3 + 2] * basis[i];
    }
    return target.setRGB(Math.max(0, r), Math.max(0, g), Math.max(0, b));
  }

  /** the same light as radiance, which is what a three LightProbe holds */
  toLightProbe(target: SphericalHarmonics3): SphericalHarmonics3 {
    for (let i = 0; i < 9; i += 1) {
      target.coefficients[i].fromArray(this.coefficients, i * 3).divideScalar(COSINE_LOBE[i]);
    }
    return target;
  }
}

function halfToFloat(value: number): number {
  const sign = value & 0x8000 ? -1 : 1;
  const exponent = (value >> 10) & 0x1f;
  const fraction = value & 0x3ff;
  if (exponent === 0) return sign * fraction * 2 ** -24;
  return sign * (1 + fraction / 1024) * 2 ** (exponent - 15);
}

export class SH9ProbeField {
  private constructor(
    readonly volumes: readonly SH9Volume[],
    private readonly inverses: readonly Float64Array[],
    private readonly coefficients: Float32Array,
    private readonly visibility: Uint8Array,
    private readonly valid: Uint8Array,
  ) {}

  get probeCount(): number {
    return this.valid.length;
  }

  static parse(buffer: ArrayBuffer): SH9ProbeField {
    const view = new DataView(buffer);
    if (buffer.byteLength < HEADER_BYTES || view.getUint32(0, true) !== MAGIC) {
      throw new Error('not a probe file');
    }
    const volumeCount = view.getUint32(4, true);
    const n = view.getUint32(8, true);
    const data = HEADER_BYTES + volumeCount * VOLUME_BYTES;
    if (buffer.byteLength !== data + n * PROBE_BYTES) throw new Error('probe file has the wrong size');

    const volumes: SH9Volume[] = [];
    let first = 0;
    for (let v = 0; v < volumeCount; v += 1) {
      const at = HEADER_BYTES + v * VOLUME_BYTES;
      const float = (i: number): number => view.getFloat32(at + i * 4, true);
      const count = (i: number): number => view.getUint16(at + 48 + i * 2, true);
      const counts: [number, number, number] = [count(0), count(1), count(2)];
      volumes.push({
        origin: [float(0), float(1), float(2)],
        steps: Array.from({ length: 9 }, (_, i) => float(i + 3)),
        counts,
        first,
      });
      first += counts[0] * counts[1] * counts[2];
    }
    if (volumeCount === 0 || first !== n) throw new Error('probe volumes do not match the probe count');

    const coefficients = new Float32Array(n * 27);
    const bands = new Int8Array(buffer, data + n * 8, n * 24);
    for (let p = 0; p < n; p += 1) {
      for (let channel = 0; channel < 3; channel += 1) {
        const base = halfToFloat(view.getUint16(data + (p * 3 + channel) * 2, true));
        coefficients[p * 27 + channel] = base;
        for (let i = 0; i < 8; i += 1) {
          coefficients[p * 27 + 3 + i * 3 + channel] = (bands[p * 24 + i * 3 + channel] / 127) * SH9_BAND_RANGE * base;
        }
      }
    }
    return new SH9ProbeField(
      volumes,
      volumes.map((volume) => invert(volume.steps)),
      coefficients,
      new Uint8Array(buffer, data + n * 6, n),
      new Uint8Array(buffer, data + n * 7, n),
    );
  }

  /**
   * light at a world position. grids that overlap blend over the last cell at their
   * edge; outside all of them the nearest edge answers.
   */
  sample(position: Point, target: SH9Sample): SH9Sample {
    target.coefficients.fill(0);
    target.sunVisibility = 0;
    let total = 0;
    let nearest = 0;
    let nearestOutside = Infinity;
    for (let v = 0; v < this.volumes.length; v += 1) {
      const outside = this.locate(v, position);
      if (outside < nearestOutside) {
        nearestOutside = outside;
        nearest = v;
      }
      if (outside < 1) total += this.accumulate(v, 1 - outside, target);
    }
    if (total === 0) {
      this.locate(nearest, position);
      total = this.accumulate(nearest, 1, target);
    }
    if (total > 0) {
      for (let i = 0; i < 27; i += 1) target.coefficients[i] /= total;
      target.sunVisibility /= total;
    }
    return target;
  }

  /** writes the grid coordinates of a position to `GRID`, returns how many cells it lies outside */
  private locate(v: number, position: Point): number {
    const { origin, counts } = this.volumes[v];
    const inverse = this.inverses[v];
    const dx = position.x - origin[0];
    const dy = position.y - origin[1];
    const dz = position.z - origin[2];
    let outside = 0;
    for (let axis = 0; axis < 3; axis += 1) {
      const g = inverse[axis * 3] * dx + inverse[axis * 3 + 1] * dy + inverse[axis * 3 + 2] * dz;
      const last = counts[axis] - 1;
      outside = Math.max(outside, -g, g - last);
      GRID[axis] = Math.min(last, Math.max(0, g));
    }
    return outside;
  }

  /** adds the trilinear mix at `GRID`, returns the weight that landed on usable probes */
  private accumulate(v: number, weight: number, target: SH9Sample): number {
    const { counts, first } = this.volumes[v];
    let total = 0;
    for (let corner = 0; corner < 8; corner += 1) {
      let index = 0;
      let share = weight;
      let stride = 1;
      for (let axis = 0; axis < 3; axis += 1) {
        const cell = Math.min(Math.floor(GRID[axis]), Math.max(0, counts[axis] - 2));
        const t = GRID[axis] - cell;
        const upper = (corner >> axis) & 1;
        share *= upper ? t : 1 - t;
        index += Math.min(cell + upper, counts[axis] - 1) * stride;
        stride *= counts[axis];
      }
      const probe = first + index;
      share *= this.valid[probe] / 255;
      if (share <= 0) continue;
      for (let i = 0; i < 27; i += 1) target.coefficients[i] += this.coefficients[probe * 27 + i] * share;
      target.sunVisibility += (this.visibility[probe] / 255) * share;
      total += share;
    }
    return total;
  }
}

const GRID = [0, 0, 0];

/** inverse of the matrix whose columns are the three step vectors, row major */
function invert(steps: readonly number[]): Float64Array {
  const [ax, ay, az, bx, by, bz, cx, cy, cz] = steps;
  const rows = [
    by * cz - bz * cy, bz * cx - bx * cz, bx * cy - by * cx,
    cy * az - cz * ay, cz * ax - cx * az, cx * ay - cy * ax,
    ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx,
  ];
  const determinant = ax * rows[0] + ay * rows[1] + az * rows[2];
  if (Math.abs(determinant) < 1e-9) throw new Error('probe volume is flat');
  return Float64Array.from(rows, (value) => value / determinant);
}
