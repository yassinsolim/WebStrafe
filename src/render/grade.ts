import { ClampToEdgeWrapping, Color, Data3DTexture, DataUtils, HalfFloatType, LinearFilter, Matrix3, RGBAFormat, Vector3 } from 'three';

/**
 * per-map color grade, applied to the hdr scene before and after tone mapping.
 * maps can override any field in meta.environment.grade.
 */
export interface ColorGrade {
  /** linear multiplier before tone mapping */
  exposure: number;
  /** log space contrast around mid grey, 1 = neutral */
  contrast: number;
  /** 1 = neutral, 0 = grey */
  saturation: number;
  /** white balance, -1 cool .. 1 warm */
  temperature: number;
  /** -1 green .. 1 magenta */
  tint: number;
  /** darkening towards the corners, 0 = off */
  vignette: number;
  /** strength of the bloom mip chain */
  bloom: number;
  /** linear hdr level where bloom starts */
  bloomThreshold: number;
  /** light shafts around the sun, 0 = off. part of bloom, so off with it */
  shafts: number;
  /** strength of the split toned film look in the lut, 0 = off. see {@link filmLook} */
  look: number;
}

export const DEFAULT_GRADE: Readonly<ColorGrade> = {
  exposure: 1,
  contrast: 1.12,
  saturation: 1.08,
  temperature: 0.04,
  tint: 0,
  vignette: 0.22,
  bloom: 0.06,
  bloomThreshold: 0.9,
  shafts: 0,
  look: 0,
};

const MID_GREY = 0.18;
/**
 * agx (troy sobotka) in the compact form of benjamin wrensch: the primaries are
 * pulled in before a log curve, so a bright sun or a muzzle flash bleaches out
 * the way film does instead of going neon. the outset is the exact inverse.
 */
const AGX_INSET = [
  0.842479062253094, 0.0423282422610123, 0.0423756549057051,
  0.0784335999999992, 0.878468636469772, 0.0784336,
  0.0792237451477643, 0.0791661274605434, 0.879142973793104,
] as const;
const AGX_OUTSET = new Matrix3().fromArray([...AGX_INSET]).invert().toArray();
const AGX_MIN_EV = -12.47393;
const AGX_MAX_EV = 4.026069;
/**
 * plain agx is flat by design. the look puts back the contrast and colour it
 * takes, the lift keeps warm shade from losing its blue
 */
const LOOK_SLOPE = 1.03;
const LOOK_LIFT = 0.02;
const LOOK_POWER = 1.1;
const LOOK_SATURATION = 1.1;

function finite(value: unknown, fallback: number, min: number, max: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
}

/** fills a partial grade from meta.json with the defaults and clamps it */
export function resolveGrade(raw: unknown, exposure = 1): ColorGrade {
  const src = typeof raw === 'object' && raw !== null ? raw as Record<string, unknown> : {};
  return {
    exposure: finite(src.exposure, exposure, 0.05, 8),
    contrast: finite(src.contrast, DEFAULT_GRADE.contrast, 0.5, 2),
    saturation: finite(src.saturation, DEFAULT_GRADE.saturation, 0, 2),
    temperature: finite(src.temperature, DEFAULT_GRADE.temperature, -1, 1),
    tint: finite(src.tint, DEFAULT_GRADE.tint, -1, 1),
    vignette: finite(src.vignette, DEFAULT_GRADE.vignette, 0, 1),
    bloom: finite(src.bloom, DEFAULT_GRADE.bloom, 0, 1),
    bloomThreshold: finite(src.bloomThreshold, DEFAULT_GRADE.bloomThreshold, 0, 16),
    shafts: finite(src.shafts, DEFAULT_GRADE.shafts, 0, 1),
    look: finite(src.look, DEFAULT_GRADE.look, 0, 1),
  };
}

/**
 * white balance as per channel gains. a cheap stand in for a proper cat02
 * adaptation: warm pushes red up and blue down, tint trades green for magenta.
 * the gains are normalised so mid grey keeps its luminance.
 */
export function whiteBalanceGains(temperature: number, tint: number, out = new Vector3()): Vector3 {
  const r = 1 + 0.18 * temperature + 0.06 * tint;
  const g = 1 - 0.12 * tint;
  const b = 1 - 0.22 * temperature + 0.06 * tint;
  const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return out.set(r / luma, g / luma, b / luma);
}

type Rgb = [number, number, number];

/** column major, like glsl */
function multiply(m: readonly number[], v: Rgb): Rgb {
  return [
    m[0] * v[0] + m[3] * v[1] + m[6] * v[2],
    m[1] * v[0] + m[4] * v[1] + m[7] * v[2],
    m[2] * v[0] + m[5] * v[1] + m[8] * v[2],
  ];
}

function luminance(c: Rgb): number {
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}

function agxCurve(x: number): number {
  const x2 = x * x;
  const x4 = x2 * x2;
  return 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + 0.4298 * x2 + 0.1191 * x - 0.00232;
}

/** agx with the look below, same constants as the shader */
function agx(input: Rgb): Rgb {
  let c = multiply(AGX_INSET, input).map((v) => {
    const ev = (Math.log2(Math.max(v, 1e-10)) - AGX_MIN_EV) / (AGX_MAX_EV - AGX_MIN_EV);
    return Math.pow(Math.max(0, agxCurve(Math.min(1, Math.max(0, ev))) * LOOK_SLOPE + LOOK_LIFT), LOOK_POWER);
  }) as Rgb;
  const luma = luminance(c);
  c = c.map((v) => luma + (v - luma) * LOOK_SATURATION) as Rgb;
  return multiply(AGX_OUTSET, c).map((v) => Math.pow(Math.max(0, v), 2.2)) as Rgb;
}

const smoothstep = (low: number, high: number, v: number): number => {
  const t = Math.min(1, Math.max(0, (v - low) / (high - low)));
  return t * t * (3 - 2 * t);
};
const encodeSrgb = (v: number): number => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
const decodeSrgb = (v: number): number => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));

/** added to the srgb encoded shadows and highlights where each of them peaks */
const SHADOW_TONE: Rgb = [-0.02, -0.003, 0.022];
const HIGHLIGHT_TONE: Rgb = [0.018, 0.005, -0.022];

/**
 * the look in the lut, srgb encoded in and out: slate shadows against warm
 * highlights, and the last bit of neon taken out of saturated colours. black,
 * white and mid grey stay what they are.
 */
export function filmLook(encoded: Rgb): Rgb {
  const luma = luminance(encoded);
  // both peak at 1, a quarter from the dark and the bright end
  const shadow = 9.4815 * luma * (1 - luma) ** 3;
  const highlight = 9.4815 * luma ** 3 * (1 - luma);
  const chroma = Math.max(...encoded) - Math.min(...encoded);
  const keep = 1 - 0.14 * smoothstep(0.45, 1, chroma);
  return encoded.map((v, i) => clamp01(luma + (v - luma) * keep + SHADOW_TONE[i] * shadow + HIGHLIGHT_TONE[i] * highlight)) as Rgb;
}

export const LOOK_LUT_SIZE = 32;

/** {@link filmLook} as a 3d lookup table, half floats so dark gradients keep their steps */
export function createLookLut(size = LOOK_LUT_SIZE): Data3DTexture {
  const data = new Uint16Array(size ** 3 * 4);
  const step = 1 / (size - 1);
  let at = 0;
  for (let b = 0; b < size; b += 1) {
    for (let g = 0; g < size; g += 1) {
      for (let r = 0; r < size; r += 1) {
        for (const v of [...filmLook([r * step, g * step, b * step]), 1]) data[at++] = DataUtils.toHalfFloat(v);
      }
    }
  }
  const texture = new Data3DTexture(data, size, size, size);
  texture.name = 'FilmLookLut';
  texture.format = RGBAFormat;
  texture.type = HalfFloatType;
  texture.minFilter = LinearFilter;
  texture.magFilter = LinearFilter;
  texture.wrapS = texture.wrapT = texture.wrapR = ClampToEdgeWrapping;
  texture.needsUpdate = true;
  return texture;
}

/** the srgb encoded colour the look turns into `wanted`. its slope stays near 1, so stepping by the error settles */
function inverseLook(wanted: Rgb, strength: number): Rgb {
  let c = wanted;
  for (let i = 0; i < 24; i += 1) {
    const seen = filmLook(c);
    c = c.map((v, k) => clamp01(v + wanted[k] - (v + (seen[k] - v) * strength))) as Rgb;
  }
  return c;
}

/** cpu mirror of the composite shader (without vignette and dither), linear in and out */
export function gradeLinear(input: [number, number, number], grade: ColorGrade): [number, number, number] {
  const wb = whiteBalanceGains(grade.temperature, grade.tint);
  let c: [number, number, number] = [
    Math.max(0, input[0] * grade.exposure * wb.x),
    Math.max(0, input[1] * grade.exposure * wb.y),
    Math.max(0, input[2] * grade.exposure * wb.z),
  ];
  c = c.map((v) => MID_GREY * Math.pow(Math.max(v, 1e-6) / MID_GREY, grade.contrast)) as [number, number, number];
  const luma = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  c = c.map((v) => Math.max(0, luma + (v - luma) * grade.saturation)) as [number, number, number];
  const display = agx(c).map(clamp01) as Rgb;
  if (grade.look === 0) return display;
  const encoded = display.map(encodeSrgb) as Rgb;
  const looked = filmLook(encoded);
  return encoded.map((v, i) => decodeSrgb(v + (looked[i] - v) * grade.look)) as Rgb;
}

function inverseAgx(display: Rgb): Rgb {
  let c = multiply(AGX_INSET, display.map((v) => Math.pow(Math.max(0, v), 1 / 2.2)) as Rgb);
  const luma = luminance(c);
  c = c.map((v) => luma + (v - luma) / LOOK_SATURATION) as Rgb;
  c = c.map((v) => {
    const target = (Math.pow(Math.max(0, v), 1 / LOOK_POWER) - LOOK_LIFT) / LOOK_SLOPE;
    // the curve only rises, so halving the interval always lands on it
    let low = 0;
    let high = 1;
    for (let i = 0; i < 40; i += 1) {
      const mid = (low + high) / 2;
      if (agxCurve(mid) < target) low = mid;
      else high = mid;
    }
    return 2 ** (((low + high) / 2) * (AGX_MAX_EV - AGX_MIN_EV) + AGX_MIN_EV);
  }) as Rgb;
  return multiply(AGX_OUTSET, c).map((v) => Math.max(0, v)) as Rgb;
}

/**
 * the linear hdr color that the grade turns into `display` (a linear, not srgb
 * encoded, display value). used so sky and fog colors authored as screen colors
 * in meta.json still show up as authored. the stages are undone in reverse order.
 */
export function inverseGrade(display: Color, grade: ColorGrade, out = new Color()): Color {
  const target: Rgb = [display.r, display.g, display.b];
  const graded = grade.look > 0 ? inverseLook(target.map((v) => encodeSrgb(clamp01(v))) as Rgb, grade.look).map(decodeSrgb) : target;
  let c = inverseAgx(graded.map((v) => Math.min(0.985, Math.max(0, v))) as Rgb);
  const luma = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  const sat = Math.max(1e-3, grade.saturation);
  c = c.map((v) => Math.max(0, luma + (v - luma) / sat)) as [number, number, number];
  c = c.map((v) => MID_GREY * Math.pow(Math.max(v, 1e-6) / MID_GREY, 1 / grade.contrast)) as [number, number, number];
  const wb = whiteBalanceGains(grade.temperature, grade.tint);
  const exposure = Math.max(1e-3, grade.exposure);
  return out.setRGB(c[0] / (exposure * wb.x), c[1] / (exposure * wb.y), c[2] / (exposure * wb.z));
}

const glslMat = (m: readonly number[]) => `mat3(${m.map((v) => v.toFixed(15)).join(', ')})`;

/** glsl for the composite: exposure, white balance, contrast, saturation, agx tone map, then the look on srgb encoded colour */
export const GRADE_GLSL = /* glsl */ `
uniform float gradeExposure;
uniform vec3 gradeWhiteBalance;
uniform float gradeContrast;
uniform float gradeSaturation;
uniform float gradeLook;
uniform sampler3D tLook;

vec3 agxToneMap(vec3 color) {
  const mat3 inset = ${glslMat(AGX_INSET)};
  const mat3 outset = ${glslMat(AGX_OUTSET)};
  vec3 x = inset * color;
  x = clamp((log2(max(x, vec3(1e-10))) + ${(-AGX_MIN_EV).toFixed(6)}) / ${(AGX_MAX_EV - AGX_MIN_EV).toFixed(6)}, 0.0, 1.0);
  vec3 x2 = x * x;
  vec3 x4 = x2 * x2;
  x = 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + 0.4298 * x2 + 0.1191 * x - 0.00232;
  x = pow(max(x * ${LOOK_SLOPE.toFixed(3)} + ${LOOK_LIFT.toFixed(3)}, vec3(0.0)), vec3(${LOOK_POWER.toFixed(3)}));
  float luma = dot(x, vec3(0.2126, 0.7152, 0.0722));
  x = vec3(luma) + (x - vec3(luma)) * ${LOOK_SATURATION.toFixed(3)};
  return pow(max(outset * x, vec3(0.0)), vec3(2.2));
}

vec3 gradeColor(vec3 color) {
  color = max(color * gradeExposure * gradeWhiteBalance, vec3(0.0));
  color = 0.18 * pow(max(color, vec3(1e-6)) / 0.18, vec3(gradeContrast));
  float luma = dot(color, vec3(0.2126, 0.7152, 0.0722));
  color = max(vec3(luma) + (color - vec3(luma)) * gradeSaturation, vec3(0.0));
  return clamp(agxToneMap(color), 0.0, 1.0);
}

vec3 applyLook(vec3 encoded) {
  if (gradeLook <= 0.0) return encoded;
  vec3 at = encoded * ${((LOOK_LUT_SIZE - 1) / LOOK_LUT_SIZE).toFixed(6)} + ${(0.5 / LOOK_LUT_SIZE).toFixed(6)};
  return mix(encoded, texture(tLook, at).rgb, gradeLook);
}
`;
