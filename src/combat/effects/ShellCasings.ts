import {
  Color,
  DynamicDrawUsage,
  Float32BufferAttribute,
  InstancedMesh,
  LatheGeometry,
  Matrix4,
  MeshStandardMaterial,
  Quaternion,
  Vector2,
  Vector3,
  type Object3D,
} from 'three';
import type { CollisionWorld } from '../../world/CollisionWorld';
import { onEffectsLayer } from '../../render/layers';
import type { FirearmId } from '../FirearmTiming';

/** cases lying around per gun; the next shot after that reuses the oldest */
export const CASINGS_PER_GUN = 12;
/** how long a case stays before it shrinks away */
export const CASING_LIFE_MS = 9000;
const SHRINK_MS = 350;

const GRAVITY = 9.8;
/** a case is dropped when it finds nothing to land on within this many trace steps */
const TRACE_STEPS = 28;
const TRACE_STEP_S = 0.07;
const MAX_BOUNCES = 4;
const SETTLE_MS = 90;

type Tone = readonly [r: number, g: number, b: number];

const BRASS: Tone = [1, 1, 1];
/** drawn dark by the anneal and the powder gas */
const NECK: Tone = [0.62, 0.47, 0.42];
/** the inside is sooted, so an empty case has a black mouth */
const SOOT: Tone = [0.03, 0.026, 0.022];

interface CasingProfile {
  length: number;
  radius: number;
  outline: readonly (readonly [radius: number, height: number, tone: Tone])[];
}

/** outline of a case from the primer over the rim, up the outside and back into the mouth, metres */
export const CASING_PROFILES: Readonly<Record<FirearmId, CasingProfile>> = {
  // .50 ae: short, fat and straight, with a rebated rim
  deagle: {
    length: 0.0327,
    radius: 0.007,
    outline: [
      [0, 0.0003, NECK], [0.0026, 0.0003, NECK], [0.0028, 0, SOOT], [0.003, 0, BRASS],
      [0.0062, 0, BRASS], [0.0065, 0.0003, BRASS], [0.0065, 0.0013, BRASS], [0.0064, 0.0015, BRASS],
      [0.0055, 0.0017, BRASS], [0.0055, 0.0028, BRASS], [0.0068, 0.0037, BRASS], [0.007, 0.004, BRASS],
      [0.0069, 0.027, BRASS], [0.0068, 0.0325, NECK], [0.0067, 0.0327, NECK],
      [0.0064, 0.0327, NECK], [0.0063, 0.0322, SOOT], [0.0062, 0.016, SOOT], [0, 0.015, SOOT],
    ],
  },
  // .338 lapua magnum: long tapered body, 20 degree shoulder, narrow neck
  awp: {
    length: 0.069,
    radius: 0.00745,
    outline: [
      [0, 0.0003, NECK], [0.0026, 0.0003, NECK], [0.0028, 0, SOOT], [0.003, 0, BRASS],
      [0.0071, 0, BRASS], [0.00745, 0.0003, BRASS], [0.00745, 0.0014, BRASS], [0.0073, 0.0016, BRASS],
      [0.0061, 0.0018, BRASS], [0.0061, 0.0031, BRASS], [0.0072, 0.0043, BRASS], [0.00745, 0.0047, BRASS],
      [0.00692, 0.052, BRASS], [0.0068, 0.0544, NECK], [0.0049, 0.0599, NECK], [0.00475, 0.0606, NECK],
      [0.00473, 0.0688, NECK], [0.0046, 0.069, NECK], [0.0044, 0.069, NECK], [0.0043, 0.0685, SOOT],
      [0.0042, 0.05, SOOT], [0, 0.049, SOOT],
    ],
  },
};

interface Casing {
  state: 'idle' | 'flying' | 'resting';
  bornMs: number;
  /** start of the current arc, or of the settling once it rests */
  legMs: number;
  legDurationMs: number;
  lands: boolean;
  bounces: number;
  readonly from: Vector3;
  readonly velocity: Vector3;
  readonly landing: Vector3;
  readonly normal: Vector3;
  readonly turn: Quaternion;
  readonly restTurn: Quaternion;
  readonly spinAxis: Vector3;
  spinRate: number;
}

const UP = new Vector3(0, 1, 0);
const HIDDEN = new Matrix4().makeScale(0, 0, 0);

const createCasing = (): Casing => ({
  state: 'idle',
  bornMs: 0,
  legMs: 0,
  legDurationMs: 0,
  lands: false,
  bounces: 0,
  from: new Vector3(),
  velocity: new Vector3(),
  landing: new Vector3(),
  normal: new Vector3(),
  turn: new Quaternion(),
  restTurn: new Quaternion(),
  spinAxis: new Vector3(),
  spinRate: 0,
});

interface CasingRack {
  mesh: InstancedMesh<LatheGeometry, MeshStandardMaterial>;
  casings: Casing[];
  next: number;
}

export interface ShellCasingsOptions {
  /** `speed` is what the case hits with, m/s */
  onBounce?: (weapon: FirearmId, point: Vector3, speed: number) => void;
  random?: () => number;
}

/**
 * spent brass. each arc is traced against the map once, when it starts, and
 * then flown from its formula, so a frame costs a few multiplications per case
 * and allocates nothing. both meshes are drawn from the start with every case
 * scaled to nothing, so the first shot has no shader to compile.
 */
export class ShellCasings {
  private readonly material = new MeshStandardMaterial({ color: 0xc08a3e, metalness: 0.9, roughness: 0.25, vertexColors: true });
  private readonly racks: Readonly<Record<FirearmId, CasingRack>>;
  private readonly random: () => number;
  private readonly position = new Vector3();
  private readonly scale = new Vector3();
  private readonly spin = new Quaternion();
  private readonly matrix = new Matrix4();
  private readonly chord = new Vector3();
  private readonly chordEnd = new Vector3();

  constructor(
    private readonly scene: Object3D,
    private readonly world: Pick<CollisionWorld, 'raycastGeometry'>,
    private readonly options: ShellCasingsOptions = {},
  ) {
    this.random = options.random ?? Math.random;
    this.racks = { deagle: this.createRack('deagle'), awp: this.createRack('awp') };
  }

  /** `bore` is the way the case points while it leaves, along the barrel; its mouth swings out to the right */
  eject(weapon: FirearmId, from: Vector3, velocity: Vector3, bore: Vector3, nowMs: number): void {
    const rack = this.racks[weapon];
    const casing = rack.casings[rack.next];
    rack.next = (rack.next + 1) % CASINGS_PER_GUN;
    casing.state = 'flying';
    casing.bornMs = nowMs;
    casing.bounces = 0;
    casing.from.copy(from);
    casing.velocity.copy(velocity);
    casing.turn.setFromUnitVectors(UP, this.chord.copy(bore).normalize());
    casing.spinAxis.set((this.random() - 0.5) * 0.7, -1, (this.random() - 0.5) * 0.7).normalize();
    casing.spinRate = 14 + this.random() * 8;
    // the ejector has already kicked it round when it clears the port, so its side shows
    casing.turn.premultiply(this.spin.setFromAxisAngle(casing.spinAxis, 0.7));
    this.traceArc(casing, weapon, nowMs);
  }

  update(nowMs: number): void {
    this.updateRack('deagle', nowMs);
    this.updateRack('awp', nowMs);
  }

  /** cases on screen, flying or lying */
  getActiveCount(): number {
    let count = 0;
    for (const weapon of ['deagle', 'awp'] as const) {
      for (const casing of this.racks[weapon].casings) if (casing.state !== 'idle') count += 1;
    }
    return count;
  }

  clear(): void {
    for (const weapon of ['deagle', 'awp'] as const) {
      const { mesh, casings } = this.racks[weapon];
      casings.forEach((casing, i) => {
        casing.state = 'idle';
        mesh.setMatrixAt(i, HIDDEN);
      });
      mesh.instanceMatrix.needsUpdate = true;
    }
  }

  dispose(): void {
    for (const weapon of ['deagle', 'awp'] as const) {
      const { mesh } = this.racks[weapon];
      mesh.removeFromParent();
      mesh.geometry.dispose();
      mesh.dispose();
    }
    this.material.dispose();
  }

  private createRack(weapon: FirearmId): CasingRack {
    const { outline, length } = CASING_PROFILES[weapon];
    const geometry = new LatheGeometry(outline.map(([r, y]) => new Vector2(r, y - length / 2)), 18);
    // a lathe lays the whole outline down once per step around the axis
    const colors = new Float32Array(geometry.getAttribute('position').count * 3);
    const tone = new Color();
    for (let i = 0; i < colors.length / 3; i += 1) tone.setRGB(...outline[i % outline.length][2]).toArray(colors, i * 3);
    geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
    const mesh = new InstancedMesh(geometry, this.material, CASINGS_PER_GUN);
    mesh.name = `ShellCasings:${weapon}`;
    mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    mesh.frustumCulled = false;
    for (let i = 0; i < CASINGS_PER_GUN; i += 1) mesh.setMatrixAt(i, HIDDEN);
    this.scene.add(onEffectsLayer(mesh));
    return { mesh, casings: Array.from({ length: CASINGS_PER_GUN }, createCasing), next: 0 };
  }

  private updateRack(weapon: FirearmId, nowMs: number): void {
    const { mesh, casings } = this.racks[weapon];
    let moved = false;
    for (let i = 0; i < casings.length; i += 1) {
      const casing = casings[i];
      if (casing.state === 'idle') continue;
      while (casing.state === 'flying' && nowMs >= casing.legMs + casing.legDurationMs) this.land(casing, weapon);
      const left = casing.bornMs + CASING_LIFE_MS + SHRINK_MS - nowMs;
      if (left <= 0) casing.state = 'idle';
      moved = true;
      if (casing.state === 'idle') {
        mesh.setMatrixAt(i, HIDDEN);
        continue;
      }
      const t = Math.max(0, nowMs - casing.legMs) / 1000;
      if (casing.state === 'flying') {
        this.flight(casing, t, this.position);
        this.spin.setFromAxisAngle(casing.spinAxis, casing.spinRate * t).multiply(casing.turn);
      } else {
        this.position.copy(casing.landing);
        this.spin.copy(casing.turn).slerp(casing.restTurn, Math.min(1, (t * 1000) / SETTLE_MS));
      }
      this.scale.setScalar(Math.min(1, left / SHRINK_MS));
      mesh.setMatrixAt(i, this.matrix.compose(this.position, this.spin, this.scale));
    }
    if (moved) mesh.instanceMatrix.needsUpdate = true;
  }

  private flight(casing: Casing, t: number, out: Vector3): Vector3 {
    out.copy(casing.from).addScaledVector(casing.velocity, t);
    out.y -= 0.5 * GRAVITY * t * t;
    return out;
  }

  /** finds where the arc that starts now comes down */
  private traceArc(casing: Casing, weapon: FirearmId, nowMs: number): void {
    casing.legMs = nowMs;
    casing.legDurationMs = TRACE_STEPS * TRACE_STEP_S * 1000;
    casing.lands = false;
    this.position.copy(casing.from);
    for (let step = 1; step <= TRACE_STEPS; step += 1) {
      this.flight(casing, step * TRACE_STEP_S, this.chordEnd);
      this.chord.copy(this.chordEnd).sub(this.position);
      const length = this.chord.length();
      const hit = this.world.raycastGeometry(this.position, this.chord, length);
      if (hit) {
        casing.lands = true;
        casing.normal.copy(hit.normal);
        casing.landing.copy(hit.point).addScaledVector(hit.normal, CASING_PROFILES[weapon].radius);
        casing.legDurationMs = (step - 1 + hit.distance / Math.max(1e-6, length)) * TRACE_STEP_S * 1000;
        return;
      }
      this.position.copy(this.chordEnd);
    }
  }

  private land(casing: Casing, weapon: FirearmId): void {
    if (!casing.lands) {
      casing.state = 'idle';
      return;
    }
    const seconds = casing.legDurationMs / 1000;
    const landedMs = casing.legMs + casing.legDurationMs;
    casing.turn.premultiply(this.spin.setFromAxisAngle(casing.spinAxis, casing.spinRate * seconds));
    casing.velocity.y -= GRAVITY * seconds;
    const into = -casing.velocity.dot(casing.normal);
    casing.bounces += 1;
    this.options.onBounce?.(weapon, casing.landing, Math.max(0, into));

    // most of the hit goes into the floor, some of the slide is kept
    casing.velocity.addScaledVector(casing.normal, into).multiplyScalar(0.55);
    const rebound = Math.max(0, into) * (0.3 + this.random() * 0.16);
    const flat = casing.normal.y > 0.7;
    if (flat && (rebound < 0.45 || casing.bounces >= MAX_BOUNCES)) {
      casing.state = 'resting';
      casing.legMs = landedMs;
      // lies on its side, pointing about where it already pointed
      this.chord.copy(UP).applyQuaternion(casing.turn).projectOnPlane(casing.normal);
      if (this.chord.lengthSq() < 1e-4) this.chord.set(1, 0, 0).projectOnPlane(casing.normal);
      casing.restTurn.setFromUnitVectors(UP, this.chord.normalize());
      return;
    }
    if (casing.bounces > MAX_BOUNCES * 2) {
      // stuck rattling down a steep ramp
      casing.state = 'idle';
      return;
    }
    casing.velocity.addScaledVector(casing.normal, Math.max(rebound, 0.3));
    casing.from.copy(casing.landing);
    this.randomSpin(casing, 8 + this.random() * 18);
    this.traceArc(casing, weapon, landedMs);
  }

  private randomSpin(casing: Casing, rate: number): void {
    casing.spinAxis.set(this.random() * 2 - 1, this.random() * 2 - 1, this.random() * 2 - 1);
    if (casing.spinAxis.lengthSq() < 1e-4) casing.spinAxis.set(1, 0, 0);
    casing.spinAxis.normalize();
    casing.spinRate = rate;
  }
}
