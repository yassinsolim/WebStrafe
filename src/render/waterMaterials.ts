import { Color, ShaderMaterial, Vector3, Vector4, type BufferGeometry, type Texture } from 'three';
import { AERIAL_GLSL, type AerialHaze } from './aerialHaze';
import { RIPPLE_MAX_SLOPE, createRippleTexture } from './rippleTexture';
import { DEEP_WATER_M } from './shoreMap';
import { PANORAMA_GLSL, type PanoramaUniforms } from './skyMaterial';

export interface WaterUniforms {
  time: { value: number };
  /** live sun, linear, as the light has it */
  sunColor: { value: Color };
  sunDir: { value: Vector3 };
  /** light an open white surface gets from the sky, linear */
  skyLight: { value: Color };
  /** made with the first water material, most maps have none */
  ripples: { value: Texture | null };
  /** see shoreMap.ts. without one everything counts as deep */
  shallows: { value: Texture | null };
  shoreRegion: { value: Vector4 };
  /** height of the lake, metres */
  level: { value: number };
  /** depth of its lowest ground, metres */
  bed: { value: number };
}

export function createWaterUniforms(): WaterUniforms {
  return {
    time: { value: 0 },
    sunColor: { value: new Color() },
    sunDir: { value: new Vector3(0, 1, 0) },
    skyLight: { value: new Color() },
    ripples: { value: null },
    shallows: { value: null },
    shoreRegion: { value: new Vector4() },
    level: { value: -1e5 },
    bed: { value: 1 },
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

// shared by the lake and the flat part of the rivers
const SURFACE_GLSL = /* glsl */ `
uniform sampler2D ripples;

// slope in xy, height in z. the layer is turned by the unit vector \`turn\`
vec3 rippleLayer(vec2 p, vec2 turn, float tile, vec2 scroll) {
  vec2 q = vec2(turn.x * p.x + turn.y * p.y, turn.x * p.y - turn.y * p.x);
  vec3 r = texture2D(ripples, q / tile + scroll * time).rgb * 2.0 - 1.0;
  r.xy *= ${RIPPLE_MAX_SLOPE.toFixed(2)};
  return vec3(turn.x * r.x - turn.y * r.y, turn.y * r.x + turn.x * r.y, r.z);
}

// schlick for a surface of small waves, they hide each other at grazing angles
float waterFresnel(float facing, float sigma) {
  return 0.02 + 0.98 * pow(1.0 - facing, 5.0 * exp(-2.69 * sigma)) / (1.0 + 22.7 * pow(sigma, 1.5));
}

// ggx highlight of the sun, wider where a pixel covers more waves
vec3 sunGlint(vec3 n, vec3 view, float sigma) {
  vec3 h = normalize(sunDir - view);
  float a2 = pow(0.045 + sigma, 2.0);
  float nh = max(dot(n, h), 0.0);
  float d = nh * nh * (a2 - 1.0) + 1.0;
  float f = 0.02 + 0.98 * pow(1.0 - max(dot(h, -view), 0.0), 5.0);
  float facing = max(max(dot(n, -view), dot(n, sunDir)), 0.1);
  return sunColor * min(a2 / (3.14159 * d * d) * f / (4.0 * facing), 6.0) * step(0.0, sunDir.y);
}
`;

const LAKE_FRAGMENT = /* glsl */ `
uniform float time;
uniform vec3 sunColor;
uniform vec3 sunDir;
uniform vec3 skyLight;
#if WATER_DETAIL > 0
uniform sampler2D shallows;
uniform vec4 shoreRegion;
uniform float bed;
#endif
varying vec3 vWorld;
${PANORAMA_GLSL}
${AERIAL_GLSL}
${SURFACE_GLSL}

void main() {
  vec3 ray = vWorld - cameraPosition;
  float dist = length(ray);
  vec3 view = ray / dist;
  vec3 swell = rippleLayer(vWorld.xz, vec2(1.0, 0.0), 211.0, vec2(-0.0061, 0.0014));
  vec3 chop = rippleLayer(vWorld.xz, vec2(0.826, 0.563), 47.0, vec2(0.017, 0.0072));
  vec2 slope = swell.xy * 0.42 + chop.xy * 0.46;
#if WATER_DETAIL > 1
  slope += rippleLayer(vWorld.xz, vec2(0.454, -0.891), 11.0, vec2(-0.053, 0.021)).xy * 0.42;
#endif
  vec3 n = normalize(vec3(-slope.x, 1.0, -slope.y));
  // the mips flatten far waves, what they lose comes back as roughness
  float sigma = mix(0.035, 0.14, smoothstep(30.0, 1500.0, dist));
  float fresnel = waterFresnel(clamp(dot(-view, n), 0.0, 1.0), sigma);
  vec3 mirror = reflect(view, n);
  // only the wave faces turned to the eye are seen from low down, they mirror higher sky
  mirror.y = abs(mirror.y) + sigma * 0.5;
  mirror = normalize(mirror);
  vec3 sky = min(panoramaSky(mirror), panoramaGain * 4.0);
  // the shore stands in front of the lowest part of the mirrored sky
  vec3 shore = skyLight * vec3(0.10, 0.13, 0.10) + sunColor * vec3(0.012, 0.013, 0.007);
  sky = mix(shore, sky, smoothstep(0.03, 0.26, mirror.y + swell.z * 0.03));

  vec3 light = skyLight + sunColor * max(sunDir.y, 0.0) * 0.3183;
  vec3 body = vec3(0.016, 0.078, 0.092);
#if WATER_DETAIL > 0
  vec2 at = (vWorld.xz - shoreRegion.xy) * shoreRegion.zw;
  vec2 rim = smoothstep(0.5, 0.42, abs(at - 0.5));
  float down = mix(1.0, clamp(1.0 - texture2D(shallows, at).r, 0.0, 1.0), rim.x * rim.y);
  float depth = down * bed;
  // the ground ends flat not far under the water, that is where the open sea starts
  float seen = mix(depth, ${DEEP_WATER_M.toFixed(1)}, smoothstep(0.35, 1.0, down));
  // red goes first on the way down and back up, so sand turns turquoise and then blue
  body = mix(body, vec3(0.30, 0.28, 0.22), exp(-seen * vec3(0.62, 0.21, 0.17)));
#endif
  vec3 color = mix(body * light, sky, fresnel) + sunGlint(n, view, sigma);
#if WATER_DETAIL > 0
  float wash = 1.0 - smoothstep(0.0, 2.2, depth);
  // lines of foam run up the shore and break apart
  float line = 0.5 + 0.5 * sin(depth * 4.2 + time * 0.8 + swell.z * 5.0);
  float foam = wash * smoothstep(0.45, 0.95, chop.z * 0.35 + wash * 0.62 + line * 0.32);
  color = mix(color, light * 0.72, foam * 0.75);
#endif
  gl_FragColor = vec4(wsAerial(color, ray), 1.0);
}
`;

const FALL_VERTEX = /* glsl */ `
varying vec3 vWorld;
varying vec2 vFlow;
varying vec3 vFacing;
void main() {
  vFlow = uv;
  vFacing = normalize(mat3(modelMatrix) * normal);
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
uniform float level;
varying vec3 vWorld;
varying vec2 vFlow;
varying vec3 vFacing;
${PANORAMA_GLSL}
${AERIAL_GLSL}
${NOISE_GLSL}
${SURFACE_GLSL}

void main() {
  vec3 ray = vWorld - cameraPosition;
  // 1 on a vertical curtain, 0 on a flat stream
  float falling = 1.0 - abs(vFacing.y);
  float rapid = smoothstep(0.005, 0.08, falling) * 0.12;
  float s = vFlow.y * 40.0 + time * 4.0;
  // strands thinner than a pixel would sparkle, they settle on their mean
  float across = fwidth(vFlow.x);
  float wide = wNoise(vec2(vFlow.x * 7.0, s * 0.07));
  float fine = mix(wNoise(vec2(vFlow.x * 31.0 + wide * 2.0, s * 0.19)), 0.5, smoothstep(0.25, 0.8, across * 31.0));
  float spray = mix(wNoise(vec2(vFlow.x * 70.0, s * 0.6)), 0.5, smoothstep(0.25, 0.8, across * 70.0));
  float foam = wide * 0.45 + fine * 0.38 + spray * 0.17;
  float edge = min(vFlow.x, 1.0 - vFlow.x) * 2.0;
  float body = smoothstep(0.0, 0.34, edge - (fine - 0.5) * 0.3);
  // white along the banks and where it plunges into the lake
  float churn = (1.0 - smoothstep(0.0, 0.4, edge)) * 0.1 + (1.0 - smoothstep(0.0, 5.0, vWorld.y - level)) * 0.25;
  // riffles over the stones of the bed, wide enough to see from the ramps
  float riffle = smoothstep(0.5, 0.86, wNoise(vec2(vFlow.x * 5.0, s * 0.9 + wide * 3.0))) * 0.17;
  float white = mix(smoothstep(0.52 - rapid, 0.98 - rapid, foam + churn + riffle), smoothstep(0.3, 0.85, foam + churn * 0.5), falling);
  vec3 albedo = mix(vec3(0.03, 0.085, 0.092), vec3(0.50, 0.55, 0.57), white);
  // lit like the slope it runs down, a stream on the shaded side stays in the shade
  vec3 facing = vFacing.y < 0.0 ? -vFacing : vFacing;
  vec3 light = skyLight * mix(0.8, 0.6, falling) + sunColor * max(dot(facing, sunDir), 0.0) * 0.24;
  vec3 color = albedo * light;
#if WATER_DETAIL > 0
  float still = (1.0 - white) * (1.0 - smoothstep(0.02, 0.25, falling));
  vec3 view = normalize(ray);
  vec2 slope = rippleLayer(vWorld.xz, vec2(1.0, 0.0), 31.0, vec2(-0.05, 0.02)).xy * 0.5
    + rippleLayer(vWorld.xz, vec2(0.6, 0.8), 13.0, vec2(0.07, 0.03)).xy * 0.5;
  vec3 n = normalize(vec3(-slope.x, 1.0, -slope.y));
  vec3 mirror = reflect(view, n);
  mirror.y = abs(mirror.y);
  vec3 sky = min(panoramaSky(mirror), panoramaGain * 4.0);
  color = mix(color, sky, waterFresnel(clamp(dot(-view, n), 0.0, 1.0), 0.09) * still) + sunGlint(n, view, 0.09) * still;
#endif
  float alpha = body * mix(mix(0.82, 0.98, white), 0.35 + 0.65 * white, falling);
  gl_FragColor = vec4(wsAerial(color, ray), alpha);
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
 * `water_lake` mirrors the sky panorama and shows its bed near the shore, `water_fall`
 * (falls and rivers) scrolls foam and `lava_fall` a glowing crust. `detail` is the
 * preset's `waterDetail` and becomes the define WATER_DETAIL. null for other names.
 */
export function buildWaterMaterial(name: string, water: WaterUniforms, panorama: PanoramaUniforms, haze: AerialHaze, detail: number): ShaderMaterial | null {
  if (name !== 'water_lake' && name !== 'water_fall' && name !== 'lava_fall') return null;
  const uniforms = { ...water, ...panorama, ...haze.uniforms };
  if (name === 'lava_fall') {
    return new ShaderMaterial({ ...FALL_STATE, name, vertexShader: FALL_VERTEX, fragmentShader: LAVA_FRAGMENT, uniforms });
  }
  water.ripples.value ??= createRippleTexture();
  const defines = { WATER_DETAIL: detail };
  return name === 'water_lake'
    ? new ShaderMaterial({ name, vertexShader: LAKE_VERTEX, fragmentShader: LAKE_FRAGMENT, uniforms, defines, toneMapped: false })
    : new ShaderMaterial({ ...FALL_STATE, name, vertexShader: FALL_VERTEX, fragmentShader: FALL_FRAGMENT, uniforms, defines });
}

/**
 * the map's meshes are faceted, a river would change from smooth to white water in
 * steps along its segments. vertices at the same place get the mean of their normals.
 */
export function smoothNormals(geometry: BufferGeometry): void {
  const position = geometry.getAttribute('position');
  const normal = geometry.getAttribute('normal');
  const places = new Map<string, { sum: Vector3; at: number[] }>();
  const one = new Vector3();
  for (let i = 0; i < position.count; i += 1) {
    const key = `${position.getX(i)},${position.getY(i)},${position.getZ(i)}`;
    let place = places.get(key);
    if (!place) places.set(key, place = { sum: new Vector3(), at: [] });
    place.sum.add(one.fromBufferAttribute(normal, i));
    place.at.push(i);
  }
  for (const { sum, at } of places.values()) {
    if (sum.lengthSq() < 1e-6) continue;
    sum.normalize();
    for (const i of at) normal.setXYZ(i, sum.x, sum.y, sum.z);
  }
  normal.needsUpdate = true;
}

const FALL_STATE = {
  transparent: true,
  depthWrite: false,
  polygonOffset: true,
  polygonOffsetFactor: -1,
  polygonOffsetUnits: -4,
  toneMapped: false,
};
