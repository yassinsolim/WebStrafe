import { BackSide, ShaderMaterial, Vector3, type Texture } from 'three';
import { AERIAL_GLSL, type AerialHaze } from './aerialHaze';

/**
 * a photographed sky: the upper half of an hdr equirect with the sun in the
 * middle column, stored as t = c / (1 + c) with srgb encoding (see
 * tools/assets/pack-cc0.ts). turned so its sun sits where the map's sun is.
 */
export const PANORAMA_GLSL = /* glsl */ `
uniform sampler2D panorama;
uniform vec3 panoramaGain;
uniform float panoramaTurn;

vec3 panoramaSky(vec3 dir) {
  float up = clamp(asin(clamp(dir.y, 0.0, 1.0)) / 1.5707963, 0.0, 1.0);
  float u = 0.5 + (atan(dir.z, dir.x) - panoramaTurn) / 6.2831853;
  // the image has no mips, so the seam behind the sun needs no derivative care
  vec3 t = texture2D(panorama, vec2(u, up)).rgb;
  return t / max(vec3(1.0) - t, vec3(0.02)) * panoramaGain;
}
`;

const VERTEX = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 clip = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = clip.xyww;
  gl_Position.z *= 0.99999;
}
`;

// linear hdr sky. the gradient keys are the map's display colours run back
// through the grade, so after tone mapping the horizon lands exactly on the
// fog colour. the sun disc is far above 1 so bloom turns it into glare.
const FRAGMENT = /* glsl */ `
#ifndef CLOUD_OCTAVES
#define CLOUD_OCTAVES 5
#endif
uniform vec3 zenith;
uniform vec3 horizon;
uniform vec3 ground;
uniform vec3 sunDisc;
uniform vec3 sunGlowColor;
uniform vec3 sunDir;
uniform vec3 cloudColor;
uniform vec3 cloudShadow;
uniform float exponent;
uniform float sunOuter;
uniform float sunInner;
uniform float sunGlow;
uniform float sunHaze;
uniform float cloudCoverage;
uniform float cloudScale;
uniform float cloudHeight;
uniform float cloudShift;
uniform float showSun;
varying vec3 vDir;

#ifdef PANORAMA
${PANORAMA_GLSL}
${AERIAL_GLSL}
#endif

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}

float fbm(vec2 p) {
  float total = 0.0;
  float amp = 0.5;
  for (int i = 0; i < CLOUD_OCTAVES; i++) {
    total += amp * noise(p);
    p = p * 2.03 + vec2(17.1, 9.2);
    amp *= 0.5;
  }
  return total;
}

void main() {
  vec3 dir = normalize(vDir);
  float h = dir.y;
#ifdef PANORAMA
  vec3 sky = panoramaSky(dir);
  // the real sun is a light, its disc in the reflections would double the highlight
  if (showSun < 0.5) sky = min(sky, panoramaGain * 6.0);
  vec3 haze = wsHazeTowards(dir);
  // the last degrees over the horizon belong to the haze the world fades into
  vec3 below = showSun < 0.5 ? mix(haze, ground, clamp(-h * 4.0, 0.0, 1.0)) : haze;
  gl_FragColor = vec4(mix(below, sky, smoothstep(-0.01, 0.075, h)), 1.0);
#else
  vec3 col = h >= 0.0
    ? mix(horizon, zenith, pow(max(h, 0.0), exponent))
    : mix(horizon, ground, clamp(-h * 4.0, 0.0, 1.0));
  float d = max(dot(dir, sunDir), 0.0);
  float cover = 0.0;
  if (cloudCoverage > 0.0 && h > 0.0) {
    vec2 uv = dir.xz / (h + 0.18) * cloudScale + vec2(cloudShift, cloudShift * 0.37);
    float n = fbm(uv);
    float edge = 1.0 - cloudCoverage;
    cover = smoothstep(edge, edge + 0.24, n) * smoothstep(0.0, cloudHeight, h);
#if CLOUD_OCTAVES > 3
    // a second sample nudged towards the sun fakes self shadowing
    float towardSun = fbm(uv + normalize(sunDir.xz + 1e-4) * 0.12);
    float shade = clamp(0.55 + (n - towardSun) * 3.2, 0.0, 1.0);
#else
    float shade = clamp(0.45 + (n - edge) * 0.8, 0.0, 1.0);
#endif
    shade = clamp(shade + 0.35 * pow(d, 4.0), 0.0, 1.0);
    vec3 lit = mix(cloudShadow, cloudColor, shade);
    // thin cloud edges near the sun glow
    lit += sunGlowColor * pow(d, 12.0) * (1.0 - smoothstep(edge, edge + 0.5, n)) * 0.8;
    col = mix(col, lit, cover * 0.94);
  }
  float glow = pow(d, 48.0) * sunGlow + pow(d, 6.0) * sunHaze * (1.0 - cover * 0.5);
  col += sunGlowColor * glow * (1.0 - cover * 0.6);
  float disc = smoothstep(sunOuter, sunInner, d) * (1.0 - cover * 0.9) * showSun;
  col = mix(col, sunDisc, disc);
  gl_FragColor = vec4(col, 1.0);
#endif
}
`;

export interface PanoramaUniforms {
  panorama: { value: Texture | null };
  /** linear tint times brightness */
  panoramaGain: { value: Vector3 };
  /** heading of the map's sun, radians */
  panoramaTurn: { value: number };
}

/** shared by the dome, its capture and the water that mirrors it */
export function createPanoramaUniforms(): PanoramaUniforms {
  return {
    panorama: { value: null },
    panoramaGain: { value: new Vector3(1, 1, 1) },
    panoramaTurn: { value: 0 },
  };
}

export function createSkyMaterial(panorama: PanoramaUniforms, haze: AerialHaze): ShaderMaterial {
  return new ShaderMaterial({
    name: 'MapSkyDome',
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    defines: { CLOUD_OCTAVES: 5 },
    uniforms: {
      zenith: { value: new Vector3() },
      horizon: { value: new Vector3() },
      ground: { value: new Vector3() },
      sunDisc: { value: new Vector3() },
      sunGlowColor: { value: new Vector3() },
      sunDir: { value: new Vector3(0, 1, 0) },
      cloudColor: { value: new Vector3() },
      cloudShadow: { value: new Vector3() },
      exponent: { value: 0.6 },
      sunOuter: { value: 0.999 },
      sunInner: { value: 0.9995 },
      sunGlow: { value: 0.35 },
      sunHaze: { value: 0.18 },
      cloudCoverage: { value: 0 },
      cloudScale: { value: 1 },
      cloudHeight: { value: 0.3 },
      cloudShift: { value: 0 },
      showSun: { value: 1 },
      ...panorama,
      ...haze.uniforms,
    },
    side: BackSide,
    depthWrite: false,
    depthTest: false,
    fog: false,
    toneMapped: false,
  });
}
