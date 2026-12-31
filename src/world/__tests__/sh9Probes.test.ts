import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { Color, DataUtils, LightProbe, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { SH9_BAND_RANGE, SH9ProbeField, SH9Sample } from '../sh9Probes';

interface TestVolume {
  origin: number[];
  steps: number[];
  counts: [number, number, number];
}
interface TestProbe {
  /** band 0, rgb */
  base: [number, number, number];
  /** bands 1 and 2 relative to band 0, 8 x rgb */
  bands?: number[];
  visibility?: number;
  valid?: boolean;
}

function encode(volumes: TestVolume[], probes: TestProbe[]): ArrayBuffer {
  const n = probes.length;
  const data = 12 + volumes.length * 56;
  const buffer = new ArrayBuffer(data + n * 32);
  const view = new DataView(buffer);
  [0x31505357, volumes.length, n].forEach((value, i) => view.setUint32(i * 4, value, true));
  volumes.forEach((volume, v) => {
    const at = 12 + v * 56;
    [...volume.origin, ...volume.steps].forEach((value, i) => view.setFloat32(at + i * 4, value, true));
    volume.counts.forEach((value, i) => view.setUint16(at + 48 + i * 2, value, true));
  });
  probes.forEach((probe, p) => {
    probe.base.forEach((value, c) => view.setUint16(data + (p * 3 + c) * 2, DataUtils.toHalfFloat(value), true));
    view.setUint8(data + n * 6 + p, Math.round((probe.visibility ?? 1) * 255));
    view.setUint8(data + n * 7 + p, probe.valid === false ? 0 : 255);
    probe.bands?.forEach((value, i) => view.setInt8(data + n * 8 + p * 24 + i, Math.round((value / SH9_BAND_RANGE) * 127)));
  });
  return buffer;
}

/** a 2 x 2 x 2 grid of 2 m cells, turned a quarter around y: grid i runs along -z, k along +x */
const TURNED: TestVolume = { origin: [10, 0, 5], steps: [0, 0, -2, 0, 2, 0, 2, 0, 0], counts: [2, 2, 2] };
const grey = (value: number, extra: Partial<TestProbe> = {}): TestProbe => ({ base: [value, value, value], ...extra });

describe('SH9ProbeField', () => {
  it('interpolates between the probes of an oriented grid', () => {
    const field = SH9ProbeField.parse(encode([TURNED], [0, 1, 2, 3, 4, 5, 6, 7].map((v) => grey(v, { visibility: v / 7 }))));
    const sample = new SH9Sample();
    // on probe i=1, j=0, k=1
    expect(field.sample(new Vector3(12, 0, 3), sample).coefficients[0]).toBeCloseTo(5, 3);
    // the middle of the cell is the mean of its corners
    expect(field.sample(new Vector3(11, 1, 4), sample).coefficients[0]).toBeCloseTo(3.5, 3);
    expect(sample.sunVisibility).toBeCloseTo(0.5, 2);
    // a quarter of the way along i only
    expect(field.sample(new Vector3(10, 0, 4.5), sample).coefficients[0]).toBeCloseTo(0.25, 3);
  });

  it('leaves out probes inside walls and answers from the edge outside the grid', () => {
    const probes = [0, 1, 2, 3, 4, 5, 6, 7].map((v) => grey(v + 1, { valid: v !== 0 }));
    const field = SH9ProbeField.parse(encode([TURNED], probes));
    const sample = new SH9Sample();
    expect(field.sample(new Vector3(11, 1, 4), sample).coefficients[0]).toBeCloseTo((2 + 3 + 4 + 5 + 6 + 7 + 8) / 7, 2);
    expect(field.sample(new Vector3(80, 50, -90), sample).coefficients[0]).toBeCloseTo(8, 3);
  });

  it('blends overlapping grids without a step', () => {
    const line = (x: number): TestVolume => ({ origin: [x, 0, 0], steps: [2, 0, 0, 0, 2, 0, 0, 0, 2], counts: [3, 1, 1] });
    const field = SH9ProbeField.parse(encode([line(0), line(5)], [...[1, 1, 1], ...[3, 3, 3]].map((v) => grey(v))));
    const sample = new SH9Sample();
    let previous = field.sample(new Vector3(0, 0, 0), sample).coefficients[0];
    expect(previous).toBeCloseTo(1, 3);
    for (let x = 0; x <= 9; x += 0.05) {
      const value = field.sample(new Vector3(x, 0, 0), sample).coefficients[0];
      expect(Math.abs(value - previous)).toBeLessThan(0.12);
      previous = value;
    }
    expect(previous).toBeCloseTo(3, 3);
  });

  it('gives a three light probe the same light it evaluates itself', () => {
    const bands = Array.from({ length: 24 }, (_, i) => Math.sin(i * 1.7) * 0.4);
    const field = SH9ProbeField.parse(encode([{ ...TURNED, counts: [1, 1, 1] }], [{ base: [2, 1, 0.5], bands }]));
    const sample = field.sample(new Vector3(10, 0, 5), new SH9Sample());
    const probe = new LightProbe();
    sample.toLightProbe(probe.sh);
    for (const [x, y, z] of [[0, 1, 0], [1, 0, 0], [0, 0, -1], [0.5, -0.3, 0.8]]) {
      const normal = new Vector3(x, y, z).normalize();
      const ours = sample.irradiance(normal, new Color());
      const theirs = probe.sh.getIrradianceAt(normal, new Vector3());
      expect(ours.r).toBeCloseTo(Math.max(0, theirs.x), 3);
      expect(ours.g).toBeCloseTo(Math.max(0, theirs.y), 3);
      expect(ours.b).toBeCloseTo(Math.max(0, theirs.z), 3);
    }
  });

  it('rejects files that are cut off or something else', () => {
    const good = encode([TURNED], Array.from({ length: 8 }, () => grey(1)));
    expect(() => SH9ProbeField.parse(good.slice(0, good.byteLength - 1))).toThrow(/size/);
    expect(() => SH9ProbeField.parse(new TextEncoder().encode('<!doctype html><html>').buffer as ArrayBuffer)).toThrow(/probe file/);
  });
});

describe('shipped probes', () => {
  it.each(['aim_ochrecut', 'surf_cascade'])('%s covers its spawns with plausible light', (id) => {
    const folder = path.join(process.cwd(), 'public/maps', id);
    const file = path.join(folder, 'probes.bin');
    expect(existsSync(file)).toBe(true);
    expect(statSync(file).size).toBeLessThan(200 * 1024);
    const bytes = readFileSync(file);
    const field = SH9ProbeField.parse(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
    const meta = JSON.parse(readFileSync(path.join(folder, 'meta.json'), 'utf8')) as { spawns: { position: [number, number, number] }[] };
    const sample = new SH9Sample();
    for (const spawn of meta.spawns) {
      const at = new Vector3(...spawn.position).add(new Vector3(0, 1.5, 0));
      const up = field.sample(at, sample).irradiance(new Vector3(0, 1, 0), new Color());
      const luminance = 0.2126 * up.r + 0.7152 * up.g + 0.0722 * up.b;
      // shade under an open sky, between a dark corner and a white overcast noon
      expect(luminance).toBeGreaterThan(0.15);
      expect(luminance).toBeLessThan(8);
    }
  });
});
