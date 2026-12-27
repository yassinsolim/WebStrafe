import {
  AdditiveBlending,
  BufferGeometry,
  Color,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  Mesh,
  ShaderMaterial,
  Sprite,
  SpriteMaterial,
  type Texture,
} from 'three';
import type { FirearmId } from '../FirearmTiming';

/** the hard flame shows for two 60 hz frames, the glow and sparks burn out after it */
export const FLAME_MS = 34;

/** one tongue of flame leaving the muzzle: direction (barrel is -z), length and width in flash scales */
type Jet = readonly [x: number, y: number, z: number, length: number, width: number];

/** the .50 AE throws one fat tongue, the rifle's brake vents to both sides as well */
const JETS: Readonly<Record<FirearmId, readonly Jet[]>> = {
  deagle: [
    [0, 0, -1, 3.4, 1.15],
    [0.55, 0.3, -1, 1.7, 0.6],
    [-0.5, 0.35, -1, 1.5, 0.55],
  ],
  awp: [
    [0, 0, -1, 4.4, 1],
    [1, 0.12, -0.35, 2.3, 0.7],
    [-1, 0.12, -0.35, 2.3, 0.7],
    [0.75, 0.55, -0.6, 1.4, 0.5],
    [-0.75, 0.55, -0.6, 1.4, 0.5],
  ],
};

const VERTEX = /* glsl */ `
attribute vec2 corner;
attribute vec4 jet;
attribute float jetWidth;
uniform float size;
varying vec2 vUv;
varying float vSeed;

void main() {
  // each tongue is a card that turns around its own axis to face the camera
  vec4 root = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
  vec3 along = (modelViewMatrix * vec4(jet.xyz, 0.0)).xyz * jet.w * size;
  vec3 view = root.xyz + along * corner.x;
  vec3 side = cross(along, view);
  side *= 1.0 / max(length(side), 1e-6);
  view += side * corner.y * jetWidth * size * 0.5;
  gl_Position = projectionMatrix * vec4(view, 1.0);
  vUv = corner;
  vSeed = jet.x * 3.7 + jet.y * 5.3;
}
`;

const FRAGMENT = /* glsl */ `
uniform vec3 color;
uniform float intensity;
uniform float seed;
varying vec2 vUv;
varying float vSeed;

void main() {
  float x = vUv.x;
  // a teardrop: narrow at the crown, widest a third of the way out, ragged at the tip
  float ripple = sin(x * 17.0 + (seed + vSeed) * 6.2831853) * 0.14 * x;
  float width = (0.22 + 0.78 * smoothstep(0.0, 0.32, x)) * pow(1.0 - x, 0.75);
  float d = abs(vUv.y + ripple) / max(width, 1e-3);
  float body = max(0.0, 1.0 - d);
  float a = body * body * (1.0 - x * x);
  if (a < 0.004) discard;
  // white hot along the middle near the crown, the weapon's colour at the edge
  float heat = body * (1.0 - x);
  gl_FragColor = vec4(mix(color, vec3(dot(color, vec3(0.45))), heat * 0.6) * a * intensity, 1.0);
}
`;

const jetGeometries = new Map<FirearmId, BufferGeometry>();

function jetGeometry(weapon: FirearmId): BufferGeometry {
  const cached = jetGeometries.get(weapon);
  if (cached) return cached;
  const jets = JETS[weapon];
  const corner: number[] = [];
  const jet: number[] = [];
  const width: number[] = [];
  const index: number[] = [];
  jets.forEach(([x, y, z, length, across], i) => {
    const l = Math.hypot(x, y, z);
    for (const [u, v] of [[0, -1], [1, -1], [1, 1], [0, 1]]) {
      corner.push(u, v);
      jet.push(x / l, y / l, z / l, length);
      width.push(across);
    }
    index.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3);
  });
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(new Float32Array(jets.length * 12), 3));
  geometry.setAttribute('corner', new Float32BufferAttribute(corner, 2));
  geometry.setAttribute('jet', new Float32BufferAttribute(jet, 4));
  geometry.setAttribute('jetWidth', new Float32BufferAttribute(width, 1));
  geometry.setIndex(index);
  jetGeometries.set(weapon, geometry);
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
  color: number;
  /** hdr multiplier, bloom turns it into the glow */
  intensity: number;
  /** size of the star at the crown, metres; the tongues are multiples of it */
  scale: number;
  lifetimeMs: number;
  /** 0..1, turns the star and roughens the tongues differently per shot */
  seed: number;
}

/**
 * gas and burning powder leaving a barrel: tongues of flame along the bore and
 * out of the brake for two frames, a star at the crown, and a soft glow that
 * dies last. the barrel points down the group's -z.
 */
export class MuzzleFlash extends Group {
  readonly flame: Mesh<BufferGeometry, ShaderMaterial>;
  private readonly star: Sprite;
  private readonly glow: Sprite;
  private scaleM = 0.1;
  private lifetimeMs = 70;
  private stretch = 1;

  constructor(starMap: Texture, glowMap: Texture) {
    super();
    this.star = createFlashSprite(starMap);
    this.glow = createFlashSprite(glowMap);
    this.flame = new Mesh(jetGeometry('deagle'), new ShaderMaterial({
      name: 'MuzzleFlame',
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      uniforms: {
        size: { value: 0.1 },
        color: { value: new Color() },
        intensity: { value: 1 },
        seed: { value: 0 },
      },
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: AdditiveBlending,
      side: DoubleSide,
      fog: false,
      toneMapped: false,
    }));
    this.flame.frustumCulled = false;
    this.add(this.glow, this.flame, this.star);
  }

  light(look: MuzzleFlashLook, renderOrder: number): void {
    this.scaleM = look.scale;
    this.lifetimeMs = look.lifetimeMs;
    this.stretch = 1.1 + look.seed * 0.35;
    this.flame.geometry = jetGeometry(look.weapon);
    const uniforms = this.flame.material.uniforms;
    (uniforms.color.value as Color).setHex(look.color);
    uniforms.intensity.value = look.intensity * 0.55;
    uniforms.seed.value = look.seed;
    uniforms.size.value = look.scale;
    this.star.material.rotation = look.seed * Math.PI * 2;
    this.star.material.color.setHex(look.color).multiplyScalar(look.intensity);
    this.glow.material.color.setHex(look.color).multiplyScalar(look.intensity * 0.22);
    this.glow.renderOrder = renderOrder;
    this.flame.renderOrder = renderOrder + 1;
    this.star.renderOrder = renderOrder + 1;
    this.burn(1, 0);
  }

  /** `opacity` is the effect's fade, the swell comes from the age */
  burn(opacity: number, ageMs: number): void {
    const t = Math.min(1, ageMs / this.lifetimeMs);
    const swell = 0.75 + 0.4 * Math.sqrt(t);
    this.flame.visible = ageMs < FLAME_MS;
    this.star.scale.set(this.scaleM * this.stretch * swell, this.scaleM * swell, 1);
    this.glow.scale.setScalar(this.scaleM * 2.6 * (0.8 + 0.5 * t));
    this.star.material.opacity = opacity;
    this.glow.material.opacity = opacity * (1 - t * 0.5);
  }

  /** the tongue geometry is shared between flashes and stays */
  dispose(): void {
    this.flame.material.dispose();
    this.star.material.dispose();
    this.glow.material.dispose();
  }
}
