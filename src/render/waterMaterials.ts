import { Color, ShaderMaterial, Vector3 } from 'three';
import { AERIAL_GLSL, type AerialHaze } from './aerialHaze';
import { PANORAMA_GLSL, type PanoramaUniforms } from './skyMaterial';

export interface WaterUniforms {
  time: { value: number };
  /** live sun, linear, as the light has it */
  sunColor: { value: Color };
  sunDir: { value: Vector3 };
  /** light an open white surface gets from the sky, linear */
  skyLight: { value: Color };
}

export function createWaterUniforms(): WaterUniforms {
  return {
    time: { value: 0 },
    sunColor: { value: new Color() },
    sunDir: { value: new Vector3(0, 1, 0) },
    skyLight: { value: new Color() },
  };
}

const NOISE_GLSL = /* glsl */ `
float wHash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float wNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(wHash(i), wHash(i + vec2(1.0, 0.0)), u.x), mix(wHash(i + vec2(0.0, 1.0)), wHash(i + vec2(1.0, 1.0)), u.x), u.y);
}
`;

const LAKE_VERTEX = /* glsl */ `
varying vec3 vWorld;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorld = world.xyz;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

const LAKE_FRAGMENT = /* glsl */ `
uniform float time;
uniform vec3 sunColor;
uniform vec3 sunDir;
uniform vec3 skyLight;
varying vec3 vWorld;
${PANORAMA_GLSL}
${AERIAL_GLSL}
${NOISE_GLSL}

float waves(vec2 p) {
  return wNoise(p * 0.11 + vec2(time * 0.05, time * 0.03)) * 1.0
    + wNoise(p * 0.31 - vec2(time * 0.11, -time * 0.07)) * 0.42
    + wNoise(mat2(0.8, 0.6, -0.6, 0.8) * p * 0.9 + time * 0.23) * 0.16;
}

void main() {
  vec3 ray = vWorld - cameraPosition;
  float dist = length(ray);
  vec3 view = ray / dist;
  // waves smaller than a pixel would sparkle, so they flatten out with distance
  float detail = 1.0 / (1.0 + dist * 0.0022);
  const float e = 0.6;
  float c = waves(vWorld.xz);
  vec2 slope = vec2(waves(vWorld.xz + vec2(e, 0.0)) - c, waves(vWorld.xz + vec2(0.0, e)) - c) / e;
  vec3 n = normalize(vec3(-slope.x * 0.55 * detail, 1.0, -slope.y * 0.55 * detail));
  float facing = clamp(dot(-view, n), 0.0, 1.0);
  float fresnel = 0.02 + 0.98 * pow(1.0 - facing, 5.0);
  vec3 mirror = reflect(view, n);
  mirror.y = abs(mirror.y);
  vec3 sky = min(panoramaSky(normalize(mirror)), panoramaGain * 4.0);
  // the shore stands in front of the lowest part of the mirrored sky
  vec3 shore = skyLight * vec3(0.10, 0.13, 0.10) + sunColor * vec3(0.012, 0.013, 0.007);
  sky = mix(shore, sky, smoothstep(0.05, 0.3, mirror.y + (c - 0.8) * 0.05));
  vec3 deep = (skyLight + sunColor * max(sunDir.y, 0.0) * 0.35) * vec3(0.018, 0.085, 0.095);
  vec3 color = mix(deep, sky, fresnel);
  float glint = max(dot(normalize(mirror), sunDir), 0.0);
  color += sunColor * (pow(glint, 420.0) * 9.0 + pow(glint, 40.0) * 0.12);
  gl_FragColor = vec4(wsAerial(color, ray), 1.0);
}
`;

const FALL_VERTEX = /* glsl */ `
varying vec3 vWorld;
varying vec2 vFlow;
void main() {
  vFlow = uv;
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorld = world.xyz;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

// u runs across the stream, v along it in units of 40 m with upstream ahead, fewer where it falls fast
const FALL_FRAGMENT = /* glsl */ `
uniform float time;
uniform vec3 sunColor;
uniform vec3 sunDir;
uniform vec3 skyLight;
varying vec3 vWorld;
varying vec2 vFlow;
${AERIAL_GLSL}
${NOISE_GLSL}

void main() {
  vec3 across = dFdx(vWorld);
  vec3 along = dFdy(vWorld);
  // 1 on a vertical curtain, 0 on a flat stream
  float falling = 1.0 - abs(normalize(cross(across, along)).y);
  float rapid = smoothstep(0.005, 0.08, falling) * 0.2;
  float s = vFlow.y * 40.0 + time * 4.0;
  float wide = wNoise(vec2(vFlow.x * 7.0, s * 0.07));
  float fine = wNoise(vec2(vFlow.x * 31.0 + wide * 2.0, s * 0.19));
  float spray = wNoise(vec2(vFlow.x * 70.0, s * 0.6));
  float foam = wide * 0.45 + fine * 0.38 + spray * 0.17;
  float edge = min(vFlow.x, 1.0 - vFlow.x) * 2.0;
  float body = smoothstep(0.0, 0.34, edge - (fine - 0.5) * 0.3);
  float white = mix(smoothstep(0.52 - rapid, 0.86 - rapid, foam + (1.0 - smoothstep(0.0, 0.4, edge)) * 0.22), smoothstep(0.2, 0.7, foam), falling);
  vec3 albedo = mix(vec3(0.09, 0.18, 0.17), vec3(0.86, 0.91, 0.93), white);
  vec3 light = skyLight + sunColor * mix(max(sunDir.y, 0.0), 0.45, falling) * 0.3183;
  float alpha = body * mix(mix(0.82, 0.98, white), 0.35 + 0.65 * white, falling);
  gl_FragColor = vec4(wsAerial(albedo * light, vWorld - cameraPosition), alpha);
}
`;

// same coordinates as the water. thick and slow, a dark crust tears over the hot flow
const LAVA_FRAGMENT = /* glsl */ `
uniform float time;
varying vec3 vWorld;
varying vec2 vFlow;
${AERIAL_GLSL}
${NOISE_GLSL}

void main() {
  float s = vFlow.y * 40.0 + time * 2.6;
  float wide = wNoise(vec2(vFlow.x * 4.0, s * 0.09));
  float fine = wNoise(vec2(vFlow.x * 15.0 + wide * 2.5, s * 0.22));
  float grain = wNoise(vec2(vFlow.x * 44.0, s * 0.7));
  float edge = min(vFlow.x, 1.0 - vFlow.x) * 2.0;
  float body = smoothstep(0.04, 0.3, edge - (fine - 0.5) * 0.3);
  float heat = wide * 0.5 + fine * 0.36 + grain * 0.14 + 0.24 * smoothstep(0.1, 0.8, edge);
  float open = smoothstep(0.42, 0.74, heat);
  vec3 glow = mix(vec3(0.05, 0.012, 0.006), vec3(1.7, 0.2, 0.018), open);
  glow = mix(glow, vec3(3.6, 1.25, 0.22), smoothstep(0.68, 0.96, heat));
  gl_FragColor = vec4(wsAerial(glow, vWorld - cameraPosition), body);
}
`;

/**
 * `water_lake` mirrors the sky panorama, `water_fall` (falls and rivers) scrolls
 * procedural foam and `lava_fall` a glowing crust. none needs a texture of its own.
 * null for other names.
 */
export function buildWaterMaterial(name: string, water: WaterUniforms, panorama: PanoramaUniforms, haze: AerialHaze): ShaderMaterial | null {
  if (name === 'water_lake') {
    return new ShaderMaterial({
      name,
      vertexShader: LAKE_VERTEX,
      fragmentShader: LAKE_FRAGMENT,
      uniforms: { ...water, ...panorama, ...haze.uniforms },
      toneMapped: false,
    });
  }
  if (name === 'water_fall' || name === 'lava_fall') {
    return new ShaderMaterial({
      name,
      vertexShader: FALL_VERTEX,
      fragmentShader: name === 'lava_fall' ? LAVA_FRAGMENT : FALL_FRAGMENT,
      uniforms: { ...water, ...haze.uniforms },
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -4,
      toneMapped: false,
    });
  }
  return null;
}
