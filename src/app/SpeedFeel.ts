import { MathUtils } from 'three';
import { createSpring, dampingFromHalflife, smoothstep, springStep } from '../viewmodel/motion';

/** m/s, about 600 u/s: a clean bhop chain gets here, running never does */
const SPEED_START = 15;
/** m/s, about 1750 u/s: a fast surf line */
const SPEED_FULL = 44;
/** how much wider the picture gets at full speed, on the tangent of half the fov */
const FOV_WIDEN = 0.13;
const FOV_HALFLIFE = 0.16;
const DIP_HALFLIFE = 0.075;
/** metres the eye sinks per m/s of fall speed, and the most it ever sinks */
const DIP_PER_SPEED = 0.0055;
const DIP_MAX = 0.075;
/** m/s, a plain jump lands at about 7 */
const DIP_MIN_SPEED = 4;

export interface SpeedFeelInput {
  /** metres per second, all axes */
  speed: number;
  /** vertical part, up is positive */
  verticalSpeed: number;
  grounded: boolean;
  /** false on pause, death and while switched off in the settings */
  active: boolean;
}

/** 0 at running speed, 1 on a fast surf line */
export function speedAmount(speed: number): number {
  return smoothstep(SPEED_START, SPEED_FULL, speed);
}

/** fov (deg) opened by `amount`, even steps in what the player sees at any base fov */
export function widenFov(fovDeg: number, amount: number): number {
  const half = Math.tan(MathUtils.degToRad(fovDeg) / 2) * (1 + FOV_WIDEN * amount);
  return MathUtils.radToDeg(Math.atan(half)) * 2;
}

/**
 * camera feedback for speed: a slightly wider view, air streaks and a short dip
 * on landing. it only changes the picture. aim, eye position for shots and the
 * movement itself never read it.
 */
export class SpeedFeel {
  private readonly amount = createSpring();
  private readonly dip = createSpring();
  private wasGrounded = true;
  private fallSpeed = 0;

  public update(dt: number, input: SpeedFeelInput): void {
    const goal = input.active && !input.grounded ? speedAmount(input.speed) : 0;
    springStep(this.amount, goal, FOV_HALFLIFE, dt);
    if (input.active && input.grounded && !this.wasGrounded && this.fallSpeed > DIP_MIN_SPEED) {
      const depth = Math.min(DIP_MAX, this.fallSpeed * DIP_PER_SPEED);
      // a critically damped spring kicked with v peaks at v / (e * y)
      this.dip.v = -depth * Math.E * dampingFromHalflife(DIP_HALFLIFE) / 2;
    }
    springStep(this.dip, 0, DIP_HALFLIFE, dt);
    this.wasGrounded = input.grounded;
    this.fallSpeed = input.grounded ? 0 : Math.max(0, -input.verticalSpeed);
  }

  /** respawns and teleports cut, nothing eases across them */
  public reset(): void {
    this.amount.x = 0;
    this.amount.v = 0;
    this.dip.x = 0;
    this.dip.v = 0;
    this.wasGrounded = true;
    this.fallSpeed = 0;
  }

  /** 0..1 */
  public getAmount(): number {
    return Math.min(1, Math.max(0, this.amount.x));
  }

  public getFov(baseFovDeg: number): number {
    return widenFov(baseFovDeg, this.getAmount());
  }

  /** metres to add to the eye height, never positive */
  public getEyeOffset(): number {
    return Math.min(0, this.dip.x);
  }
}
