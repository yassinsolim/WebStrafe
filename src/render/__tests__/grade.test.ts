import { Color } from 'three';
import { describe, expect, it } from 'vitest';
import { DEFAULT_GRADE, filmLook, gradeLinear, inverseGrade, resolveGrade, whiteBalanceGains } from '../grade';

// seeded so a failure always reproduces
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

const GRADES = [
  DEFAULT_GRADE,
  resolveGrade({ exposure: 1.05, contrast: 1.1, saturation: 1.06, temperature: 0.02, vignette: 0.26 }),
  resolveGrade({ exposure: 0.74, contrast: 1.16, saturation: 1.1, temperature: 0.03 }),
  resolveGrade({ exposure: 0.8, contrast: 1.12, saturation: 1.04, temperature: 0.05, tint: -0.2 }),
  resolveGrade({ exposure: 0.9, contrast: 1.1, saturation: 1.05, look: 1 }),
];

describe('color grade', () => {
  it('inverts exactly, so authored sky and fog colors show as authored', () => {
    // any color the grade can put on screen has to come back out of the inverse.
    // (very bright saturated colors can't be shown at all, the curve desaturates them)
    const random = rng(7);
    let worst = 0;
    for (const grade of GRADES) {
      for (let i = 0; i < 4000; i += 1) {
        const hdr = (): number => 0.002 * 1000 ** random();
        const input: [number, number, number] = [hdr(), hdr(), hdr()];
        const display = gradeLinear(input, grade);
        // the look comes after the curve and can take a channel back under its ceiling
        if (Math.max(...display, ...gradeLinear(input, { ...grade, look: 0 })) > 0.985) continue;
        // and it clips a pure hue to the edge of the gamut, what was behind that is gone
        if (grade.look > 0 && Math.min(...display) < 1e-4) continue;
        const linear = inverseGrade(new Color(...display), grade);
        const out = gradeLinear([linear.r, linear.g, linear.b], grade);
        worst = Math.max(worst, ...out.map((v, c) => Math.abs(v - display[c])));
      }
    }
    expect(worst).toBeLessThan(1e-4);
  });

  it('keeps some blue in a warm shadow instead of crushing it to black', () => {
    // a tan wall in the shade, linear hdr before the grade
    const out = gradeLinear([0.08, 0.033, 0.0126], resolveGrade({ exposure: 1.05, contrast: 1.1, saturation: 1.06 }));
    expect(out[2]).toBeGreaterThan(0.004);
    expect(out[0]).toBeGreaterThan(out[1]);
    expect(out[1]).toBeGreaterThan(out[2]);
  });

  it('cools shadows and warms highlights, greys keep their ends and their middle', () => {
    for (const grey of [0, 0.5, 1]) {
      for (const value of filmLook([grey, grey, grey])) expect(Math.abs(value - grey)).toBeLessThan(0.004);
    }
    const shadow = filmLook([0.25, 0.25, 0.25]);
    const stone = filmLook([0.75, 0.75, 0.75]);
    expect(shadow[2] - shadow[0]).toBeGreaterThan(0.02);
    expect(stone[0] - stone[2]).toBeGreaterThan(0.02);
    // neon loses chroma, a muted colour keeps all but the tone
    const neon = filmLook([0, 1, 0.2]);
    expect(Math.max(...neon) - Math.min(...neon)).toBeLessThan(0.93);
  });

  it('white balance keeps mid grey luminance', () => {
    for (const [temperature, tint] of [[0.3, 0], [-0.4, 0.2], [0.05, -0.5]]) {
      const g = whiteBalanceGains(temperature, tint);
      expect(0.2126 * g.x + 0.7152 * g.y + 0.0722 * g.z).toBeCloseTo(1, 6);
    }
  });

  it('clamps bad values from meta.json', () => {
    const grade = resolveGrade({ exposure: -3, contrast: 'high', saturation: 9, vignette: Number.NaN });
    expect(grade.exposure).toBe(0.05);
    expect(grade.contrast).toBe(DEFAULT_GRADE.contrast);
    expect(grade.saturation).toBe(2);
    expect(grade.vignette).toBe(DEFAULT_GRADE.vignette);
  });
});
