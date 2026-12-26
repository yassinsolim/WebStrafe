import {
  BufferGeometry,
  DoubleSide,
  Float32BufferAttribute,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  ShaderMaterial,
  Vector2,
  Vector3,
  type Camera,
} from 'three';
import { onEffectsLayer } from './layers';

const MAX_STREAKS = 110;
/** edge of the cube of air that is repeated around the camera, metres */
const BOX = 24;
/** a mote smears over the distance it passes in this time, seconds */
const SHUTTER = 0.02;

const VERTEX = /* glsl */ `
attribute vec2 corner;
attribute vec4 seed;
uniform vec3 wrap;
uniform vec3 eye;
uniform vec3 velocity;
uniform vec2 resolution;
uniform float amount;
varying float vAlpha;
varying vec2 vCorner;

void main() {
  vec3 mote = (fract(seed.xyz - wrap) - 0.5) * ${BOX.toFixed(1)};
  vec3 smear = velocity * ${SHUTTER.toFixed(3)} * (0.6 + 0.8 * seed.w);
  vec4 head = projectionMatrix * viewMatrix * vec4(eye + mote + smear * 0.5, 1.0);
  vec4 tail = projectionMatrix * viewMatrix * vec4(eye + mote - smear * 0.5, 1.0);
  vCorner = corner;
  vAlpha = 0.0;
  if (head.w < 0.4 || tail.w < 0.4) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  vec2 a = head.xy / head.w;
  vec2 b = tail.xy / tail.w;
  vec2 pixels = (a - b) * resolution * 0.5;
  float span = length(pixels);
  vec2 across = span > 1e-3 ? vec2(-pixels.y, pixels.x) / span : vec2(0.0, 1.0);
  float width = clamp(9.0 / head.w, 1.0, 2.2);
  gl_Position = corner.x > 0.0 ? head : tail;
  gl_Position.xy += across * corner.y * width / resolution * 2.0 * gl_Position.w;
  // the middle of the screen stays clean, that is where the player aims
  float edge = smoothstep(0.45, 1.05, length((a + b) * 0.5));
  float range = length(mote);
  float depth = smoothstep(1.2, 3.0, range) * (1.0 - smoothstep(7.0, ${(BOX / 2).toFixed(1)}, range));
  vAlpha = edge * depth * amount * (0.35 + 0.65 * seed.w) * smoothstep(3.0, 14.0, span);
}
`;

const FRAGMENT = /* glsl */ `
varying float vAlpha;
varying vec2 vCorner;

void main() {
  float along = 1.0 - vCorner.x * vCorner.x;
  float across = 1.0 - vCorner.y * vCorner.y;
  gl_FragColor = vec4(vec3(1.15, 1.12, 1.06), vAlpha * along * across * 0.34);
}
`;

/**
 * dust hanging still in the air, seen as short streaks along the edges of the
 * view once the player is fast enough. the motes stay put in the world, so the
 * streaks follow the real motion. one draw call, off below the speed threshold.
 */
export class AirStreaks {
  public readonly mesh: Mesh<BufferGeometry, ShaderMaterial>;
  private readonly geometry = new InstancedBufferGeometry();

  constructor(random: () => number = Math.random) {
    this.geometry.setAttribute('position', new Float32BufferAttribute(new Float32Array(12), 3));
    this.geometry.setAttribute('corner', new Float32BufferAttribute([-1, -1, -1, 1, 1, -1, 1, 1], 2));
    this.geometry.setIndex([0, 1, 2, 1, 3, 2]);
    const seeds = new Float32Array(MAX_STREAKS * 4);
    for (let i = 0; i < seeds.length; i += 1) seeds[i] = random();
    this.geometry.setAttribute('seed', new InstancedBufferAttribute(seeds, 4));
    this.geometry.instanceCount = MAX_STREAKS;
    this.mesh = onEffectsLayer(new Mesh(this.geometry, new ShaderMaterial({
      name: 'AirStreaks',
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      uniforms: {
        wrap: { value: new Vector3() },
        eye: { value: new Vector3() },
        velocity: { value: new Vector3() },
        resolution: { value: new Vector2(1920, 1080) },
        amount: { value: 0 },
      },
      transparent: true,
      depthWrite: false,
      side: DoubleSide,
      toneMapped: false,
    })));
    this.mesh.name = 'AirStreaks';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 3;
    this.mesh.visible = false;
  }

  /** 0..1 share of the motes that is drawn */
  public setDensity(density: number): void {
    this.geometry.instanceCount = Math.round(MAX_STREAKS * Math.min(1, Math.max(0, density)));
  }

  public setResolution(width: number, height: number): void {
    (this.mesh.material.uniforms.resolution.value as Vector2).set(Math.max(1, width), Math.max(1, height));
  }

  public update(camera: Camera, velocity: Vector3, amount: number): void {
    this.mesh.visible = amount > 0.01;
    if (!this.mesh.visible) return;
    const { wrap, eye, velocity: smear, amount: strength } = this.mesh.material.uniforms;
    const { x, y, z } = camera.position;
    // wrapped here in doubles, floats run out of digits far from the origin
    (wrap.value as Vector3).set((x / BOX) % 1, (y / BOX) % 1, (z / BOX) % 1);
    (eye.value as Vector3).copy(camera.position);
    (smear.value as Vector3).copy(velocity);
    strength.value = amount;
  }

  public dispose(): void {
    this.mesh.removeFromParent();
    this.geometry.dispose();
    this.mesh.material.dispose();
  }
}
