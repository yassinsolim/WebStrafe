import { PointLight, type Object3D, type Vector3 } from 'three';
import type { FirearmId } from '../FirearmTiming';

/** candela at the first frame, metres of reach, and how long the light takes to die */
const FLASHES: Readonly<Record<FirearmId, { color: number; intensity: number; reach: number; ms: number }>> = {
  deagle: { color: 0xffb070, intensity: 26, reach: 11, ms: 60 },
  awp: { color: 0xffcf96, intensity: 48, reach: 16, ms: 75 },
};

/**
 * lights the walls and floor around a shot for a few frames. the light sits in
 * the scene all the time at zero, because adding one on the shot would change
 * the light count and recompile every world material mid fight.
 */
export class MuzzleLight {
  readonly light = new PointLight(0xffffff, 0, 1, 2);
  private weapon: FirearmId = 'deagle';
  private firedMs = Number.NEGATIVE_INFINITY;

  constructor(scene: Object3D) {
    this.light.name = 'MuzzleLight';
    scene.add(this.light);
  }

  /** off costs nothing per pixel; switching recompiles once, from the settings screen */
  setEnabled(enabled: boolean): void {
    this.light.visible = enabled;
  }

  flash(position: Vector3, weapon: FirearmId, nowMs: number): void {
    const look = FLASHES[weapon];
    this.light.position.copy(position);
    this.light.color.setHex(look.color);
    this.light.distance = look.reach;
    this.light.intensity = look.intensity;
    this.weapon = weapon;
    this.firedMs = nowMs;
  }

  update(nowMs: number): void {
    if (this.light.intensity === 0) return;
    const look = FLASHES[this.weapon];
    const left = Math.max(0, 1 - Math.max(0, nowMs - this.firedMs) / look.ms);
    this.light.intensity = look.intensity * left * left;
  }

  isLit(): boolean {
    return this.light.visible && this.light.intensity > 0;
  }

  dispose(): void {
    this.light.removeFromParent();
    this.light.dispose();
  }
}
