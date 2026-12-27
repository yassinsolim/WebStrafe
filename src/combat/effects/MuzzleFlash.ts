import {
  AdditiveBlending,
  BufferGeometry,
  Color,
  CustomBlending,
  DoubleSide,
  Float32BufferAttribute,
  Mesh,
  OneFactor,
  OneMinusSrcAlphaFactor,
  ShaderMaterial,
  Sprite,
  SpriteMaterial,
  type Texture,
} from 'three';
import type { FirearmId } from '../FirearmTiming';

type Vec = readonly [x: number, y: number, z: number];

/** a sheet of flame from `root` along `dir`, turned around its own axis to face the camera */
interface Jet {
  root: Vec;
  dir: Vec;
  length: number;
  width: number;
  heat: number;
}

/** a ball of burning gas, always facing the camera, so the flash has depth from every side */
interface Billow {
  at: Vec;
  radius: number;
  heat: number;
}

interface FlashShape {
  jets: readonly Jet[];
  billows: readonly Billow[];
  /** radius of the soft light around it all */
  glow: number;
  /** most the whole flash turns around the bore from shot to shot, radians */
  roll: number;
}

/**
 * everything in flash scales with the barrel along -z and the crown at the
 * origin. listed far to near, which is also the order it blends in.
 */
const SHAPES: Readonly<Record<FirearmId, FlashShape>> = {
  // a short barrel burns half its powder outside: one fat tongue ahead, flares around the crown
  deagle: {
    glow: 4.2,
    roll: Math.PI,
    jets: [
      { root: [0, 0, 0], dir: [0, 0, -1], length: 3.4, width: 1.3, heat: 0.95 },
      { root: [0, 0, 0.05], dir: [0.8, 0.5, -0.5], length: 1.5, width: 0.62, heat: 0.75 },
      { root: [0, 0, 0.05], dir: [-0.85, 0.3, -0.45], length: 1.35, width: 0.58, heat: 0.7 },
      { root: [0, 0, 0.05], dir: [0.1, -0.9, -0.5], length: 1.1, width: 0.5, heat: 0.6 },
    ],
    billows: [
      { at: [0.05, 0.08, -2.5], radius: 0.62, heat: 0.4 },
      { at: [-0.12, 0.05, -1.6], radius: 0.8, heat: 0.55 },
      { at: [0.1, -0.05, -0.8], radius: 0.72, heat: 0.75 },
      { at: [0, 0, -0.1], radius: 0.44, heat: 1.35 },
    ],
  },
  // the brake throws most of the gas out of its side vents and a little back,
  // which leaves only a short tongue ahead of the crown
  awp: {
    glow: 4.6,
    roll: 0.22,
    jets: [
      { root: [0, 0, 0], dir: [0, 0, -1], length: 2.4, width: 0.8, heat: 0.95 },
      { root: [0.1, 0, 0.14], dir: [1, 0.1, 0.12], length: 2.3, width: 0.95, heat: 0.95 },
      { root: [-0.1, 0, 0.14], dir: [-1, 0.1, 0.12], length: 2.3, width: 0.95, heat: 0.95 },
      { root: [0.1, 0, 0.4], dir: [1, 0.18, 0.45], length: 1.7, width: 0.7, heat: 0.8 },
      { root: [-0.1, 0, 0.4], dir: [-1, 0.18, 0.45], length: 1.7, width: 0.7, heat: 0.8 },
    ],
    billows: [
      { at: [0, 0.05, -1.5], radius: 0.5, heat: 0.45 },
      { at: [0, 0, -0.75], radius: 0.52, heat: 0.7 },
      { at: [1.45, 0.16, 0.3], radius: 0.58, heat: 0.42 },
      { at: [-1.45, 0.16, 0.3], radius: 0.58, heat: 0.42 },
      { at: [0.85, 0.08, 0.24], radius: 0.56, heat: 0.65 },
      { at: [-0.85, 0.08, 0.24], radius: 0.56, heat: 0.65 },
      { at: [0.38, 0.03, 0.16], radius: 0.42, heat: 0.95 },
      { at: [-0.38, 0.03, 0.16], radius: 0.42, heat: 0.95 },
      { at: [0, 0, 0], radius: 0.4, heat: 1.45 },
    ],
  },
};

const JET = 0;
const BILLOW = 1;
const GLOW = 2;

const VERTEX = /* glsl */ `
attribute vec2 corner;
attribute vec4 axis;
attribute vec4 card;
uniform float size;
uniform float life;
uniform float seed;
uniform float roll;
varying vec2 vUv;
varying vec3 vCard;

float hash(float n) { return fract(sin(n * 91.7 + seed * 47.3) * 4375.85); }

void main() {
  // card: width, heat, kind, number; axis: direction and length
  float c = cos(roll);
  float s = sin(roll);
  mat3 turn = mat3(c, s, 0.0, -s, c, 0.0, 0.0, 0.0, 1.0);
  float vary = hash(card.w);
  // the gas is out within a frame and keeps swelling while it burns off
  float swell = 0.78 + 0.5 * sqrt(life);
  vec4 root = modelViewMatrix * vec4(turn * position * size * mix(1.0, swell, 0.7), 1.0);
  vec3 view = root.xyz;
  float seen = 1.0;
  if (card.z < 0.5) {
    vec3 dir = normalize((modelViewMatrix * vec4(turn * axis.xyz, 0.0)).xyz);
    vec3 side = cross(dir, normalize(root.xyz));
    float turned = length(side);
    // end on, a sheet is only a sliver: the billows carry the flash from there
    seen = smoothstep(0.08, 0.4, turned);
    view += dir * axis.w * corner.x * size * swell * (0.75 + 0.5 * vary);
    view += side / max(turned, 1e-4) * corner.y * card.x * 0.5 * size * swell;
  } else {
    float a = vary * 6.2831853;
    mat2 spin = mat2(cos(a), sin(a), -sin(a), cos(a));
    float grow = card.z > 1.5 ? 1.0 : swell * (0.85 + 0.3 * vary);
    view.xy += spin * corner * card.x * size * grow;
  }
  gl_Position = projectionMatrix * vec4(view, 1.0);
  vUv = corner;
  vCard = vec3(card.y * seen, card.z, vary);
}
`;

const FRAGMENT = /* glsl */ `
uniform sampler2D noise;
uniform vec3 color;
uniform float intensity;
uniform float opacity;
uniform float life;
varying vec2 vUv;
varying vec3 vCard;

void main() {
  if (vCard.y > 1.5) {
    // light in the haze around the flame, adds and covers nothing
    float g = max(0.0, 1.0 - length(vUv));
    gl_FragColor = vec4(color * g * g * g * intensity * vCard.x * opacity, 0.0);
    return;
  }
  vec2 at = vec2(vCard.z * 7.3, vCard.z * 3.1);
  float body;
  float rag;
  if (vCard.y < 0.5) {
    // a sheet: narrow at the vent, widest halfway, torn into strands towards the tip
    float x = vUv.x;
    vec4 n = texture2D(noise, vec2(x * 0.5 - life * 0.35, vUv.y * 0.42) + at);
    float width = (0.3 + 0.7 * smoothstep(0.0, 0.45, x)) * sqrt(max(0.0, 1.0 - x));
    body = 1.0 - abs(vUv.y) / max(width, 1e-3);
    body = min(body, (1.0 - x) * 1.6);
    rag = mix(n.r, n.g, 0.55) * (0.25 + 0.75 * x);
  } else {
    float r = length(vUv);
    vec4 n = texture2D(noise, vUv * (0.36 - life * 0.08) + at);
    body = 1.0 - r;
    rag = n.r * 0.6 + n.g * 0.4;
  }
  // the noise eats into the flame from the edge, deeper as it burns off
  float d = body - rag * (0.55 + 0.55 * life);
  float cover = smoothstep(0.0, 0.3, d);
  if (cover * opacity < 0.004) discard;
  // deep orange rags, the weapon's amber inside, white only where it is hottest
  float heat = clamp(vCard.x * (0.35 + 1.25 * d) * (1.0 - 0.45 * life), 0.0, 1.4);
  vec3 tint = mix(vec3(1.0, 0.2, 0.03), color, smoothstep(0.12, 0.5, heat));
  tint = mix(tint, vec3(1.0, 0.86, 0.66), smoothstep(0.75, 1.2, heat));
  float power = intensity * (0.05 + 0.95 * heat * heat * heat);
  gl_FragColor = vec4(tint * power * cover, cover * 0.85) * opacity;
}
`;

const geometries = new Map<FirearmId, BufferGeometry>();

function flashGeometry(weapon: FirearmId): BufferGeometry {
  const cached = geometries.get(weapon);
  if (cached) return cached;
  const shape = SHAPES[weapon];
  const position: number[] = [];
  const corner: number[] = [];
  const axis: number[] = [];
  const card: number[] = [];
  const index: number[] = [];
  const add = (at: Vec, dir: Vec, length: number, width: number, heat: number, kind: number) => {
    const n = position.length / 3;
    const l = Math.hypot(...dir) || 1;
    for (const [u, v] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      position.push(...at);
      corner.push(kind === JET ? (u + 1) / 2 : u, v);
      axis.push(dir[0] / l, dir[1] / l, dir[2] / l, length);
      card.push(width, heat, kind, n / 4 + 1);
    }
    index.push(n, n + 1, n + 2, n, n + 2, n + 3);
  };
  add([0, 0, 0], [0, 0, 0], 0, shape.glow, 0.05, GLOW);
  for (const jet of shape.jets) add(jet.root, jet.dir, jet.length, jet.width, jet.heat, JET);
  for (const billow of shape.billows) add(billow.at, [0, 0, 0], 0, billow.radius, billow.heat, BILLOW);
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(position, 3));
  geometry.setAttribute('corner', new Float32BufferAttribute(corner, 2));
  geometry.setAttribute('axis', new Float32BufferAttribute(axis, 4));
  geometry.setAttribute('card', new Float32BufferAttribute(card, 4));
  geometry.setIndex(index);
  geometries.set(weapon, geometry);
  return geometry;
}

/** a camera-facing additive glow; never culled, so its first frame always draws */
export function createFlashSprite(map: Texture): Sprite {
  const sprite = new Sprite(new SpriteMaterial({
    map,
    transparent: true,
    blending: AdditiveBlending,
    depthWrite: false,
    depthTest: true,
  }));
  sprite.frustumCulled = false;
  sprite.renderOrder = 3;
  return sprite;
}

export interface MuzzleFlashLook {
  weapon: FirearmId;
  /** the flame between its white core and its orange rags */
  color: number;
  /** hdr multiplier, bloom turns it into the glow */
  intensity: number;
  /** metres per flash scale, the unit the shapes are drawn in */
  scale: number;
  lifetimeMs: number;
  /** 0..1, turns the flash and tears its flames differently per shot */
  seed: number;
}

/**
 * gas and burning powder leaving a barrel: sheets of flame out of the crown and
 * the brake's vents, balls of burning gas along them and a white core, all in
 * one mesh. the barrel points down its -z.
 *
 * it blends premultiplied: the flame covers part of what is behind it, so it
 * stays amber in front of a sunlit wall instead of adding up to white.
 */
export class MuzzleFlash extends Mesh<BufferGeometry, ShaderMaterial> {
  private lifetimeMs = 70;

  constructor(noise: Texture) {
    super(flashGeometry('deagle'), new ShaderMaterial({
      name: 'MuzzleFlash',
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      uniforms: {
        noise: { value: noise },
        size: { value: 0.1 },
        roll: { value: 0 },
        seed: { value: 0 },
        life: { value: 0 },
        color: { value: new Color() },
        intensity: { value: 1 },
        opacity: { value: 1 },
      },
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: CustomBlending,
      blendSrc: OneFactor,
      blendDst: OneMinusSrcAlphaFactor,
      side: DoubleSide,
      fog: false,
      toneMapped: false,
    }));
    this.frustumCulled = false;
  }

  light(look: MuzzleFlashLook, renderOrder: number): void {
    this.lifetimeMs = look.lifetimeMs;
    this.geometry = flashGeometry(look.weapon);
    this.renderOrder = renderOrder;
    const u = this.material.uniforms;
    (u.color.value as Color).setHex(look.color);
    u.intensity.value = look.intensity;
    u.seed.value = look.seed;
    u.size.value = look.scale * (0.9 + 0.25 * look.seed);
    // the seed's fine digits, so the turn doesn't follow the size
    u.roll.value = ((look.seed * 13) % 1 * 2 - 1) * SHAPES[look.weapon].roll;
    this.burn(1, 0);
  }

  /** `opacity` is the effect's fade, how far it has burnt off comes from the age */
  burn(opacity: number, ageMs: number): void {
    const u = this.material.uniforms;
    u.opacity.value = opacity;
    u.life.value = Math.min(1, ageMs / this.lifetimeMs);
  }

  /** the geometry is shared between flashes and stays */
  dispose(): void {
    this.material.dispose();
  }
}
