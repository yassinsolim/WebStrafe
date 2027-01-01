import { wrapBotAngle } from './BotPerception';
import { gaussian } from './Inaccuracy';

/** How one bot moves its crosshair. */
export interface BotAimParams {
  /** Max turn speed (rad/s). */
  turnRateRadPerSec: number;
  /** Fitts's law: a flick takes a + b * log2(distance / width + 1) seconds. */
  flickBaseSec: number;
  flickPerBitSec: number;
  /** Spread of a flick's length, as a share of it: overshoot, then a correction. */
  flickError: number;
}

/** Crosshair window a flick is aimed into, radians. */
const FLICK_WIDTH_RAD = 0.02;
/** Target steps larger than this are a new place to look, not motion to follow. */
const TARGET_JUMP_RAD = 0.12;
const DAMPING_RATIO = 0.85;
const MAX_STEP_SEC = 1 / 120;
const TREMOR_RAD = 0.0004;
const STEADY_RAD_PER_SEC = 0.5;

const blend = (rate: number, dt: number): number => 1 - Math.exp(-rate * dt);

interface Axis {
  velocity: number;
  /** Where the current movement ends, relative to the view. */
  goal: number;
  /** The goal smoothed, so a new movement never starts with a jolt. */
  lead: number;
  /** Target motion the current movement follows, and the running estimate of it. */
  drift: number;
  targetVelocity: number;
  lastTarget: number;
  tremor: number;
}

const newAxis = (): Axis => ({
  velocity: 0, goal: 0, lead: 0, drift: 0, targetVelocity: 0, lastTarget: 0, tremor: 0,
});

/**
 * A hand on the mouse. It looks at the target only when it plans a movement, a few times a
 * second. Each movement takes a time set by Fitts's law, lands slightly off, and the next one
 * corrects it. A damped spring carries it out, so the view never snaps.
 */
export class BotAim {
  /** Turn applied by the last step, radians. */
  yawDelta = 0;
  pitchDelta = 0;
  private yaw = newAxis();
  private pitch = newAxis();
  private planSec = 0;
  private stiffness = 16;
  private following = false;

  constructor(
    private readonly params: BotAimParams,
    private readonly random: () => number,
  ) {}

  reset(): void {
    this.yaw = newAxis();
    this.pitch = newAxis();
    this.yawDelta = this.pitchDelta = this.planSec = 0;
    this.following = false;
  }

  /** Comes to rest wherever the view points now. */
  rest(dt: number): void {
    this.following = false;
    this.planSec = 0;
    for (const axis of [this.yaw, this.pitch]) {
      axis.goal = axis.drift = axis.targetVelocity = 0;
    }
    this.move(dt, 0);
  }

  /** True while the crosshair keeps up with its target instead of swinging toward it. */
  get steady(): boolean {
    return Math.hypot(this.yaw.velocity - this.yaw.drift, this.pitch.velocity - this.pitch.drift) < STEADY_RAD_PER_SEC;
  }

  /** Moves toward a target `yawError`, `pitchError` radians away from the view at `viewYaw`, `viewPitch`. */
  step(dt: number, viewYaw: number, viewPitch: number, yawError: number, pitchError: number): void {
    if (dt <= 0) {
      this.yawDelta = this.pitchDelta = 0;
      return;
    }
    this.watch(this.yaw, viewYaw + yawError, dt);
    this.watch(this.pitch, viewPitch + pitchError, dt);
    this.following = true;

    this.planSec -= dt;
    if (this.planSec <= 0) {
      this.plan(yawError, pitchError);
    }
    this.move(dt, TREMOR_RAD);
  }

  private watch(axis: Axis, target: number, dt: number): void {
    const moved = wrapBotAngle(target - axis.lastTarget);
    axis.lastTarget = target;
    if (this.following && Math.abs(moved) < TARGET_JUMP_RAD) {
      axis.targetVelocity += (moved / dt - axis.targetVelocity) * blend(14, dt);
    } else {
      axis.targetVelocity = 0;
    }
  }

  private plan(yawError: number, pitchError: number): void {
    const { flickBaseSec, flickPerBitSec, flickError } = this.params;
    const distance = Math.hypot(yawError, pitchError);
    const duration = flickBaseSec + flickPerBitSec * Math.log2(distance / FLICK_WIDTH_RAD + 1);
    const length = 1 + flickError * gaussian(this.random);
    const slant = flickError * 0.3 * gaussian(this.random);
    this.stiffness = Math.max(11, Math.min(28, 4.5 / duration));
    this.yaw.goal = yawError * length - pitchError * slant;
    this.pitch.goal = pitchError * length + yawError * slant;
    this.yaw.drift = this.yaw.targetVelocity;
    this.pitch.drift = this.pitch.targetVelocity;
    this.planSec = 0.8 * duration + 0.05 * (0.7 + 0.6 * this.random());
  }

  private move(dt: number, tremor: number): void {
    this.yawDelta = this.pitchDelta = 0;
    const steps = Math.max(1, Math.ceil(dt / MAX_STEP_SEC - 1e-6));
    const h = dt / steps;
    for (let i = 0; i < steps; i += 1) {
      this.push(this.yaw, h);
      this.push(this.pitch, h);
      const speed = Math.hypot(this.yaw.velocity, this.pitch.velocity);
      const scale = speed > this.params.turnRateRadPerSec ? this.params.turnRateRadPerSec / speed : 1;
      this.yawDelta += this.advance(this.yaw, scale, h, tremor);
      this.pitchDelta += this.advance(this.pitch, scale, h, tremor);
    }
  }

  private push(axis: Axis, h: number): void {
    axis.goal += axis.drift * h;
    axis.lead += axis.drift * h;
    axis.lead += (axis.goal - axis.lead) * blend(40, h);
    const k = this.stiffness;
    axis.velocity += (k * k * axis.lead - 2 * DAMPING_RATIO * k * (axis.velocity - axis.drift)) * h;
  }

  /** Goals are relative to the view, so turning by `delta` brings them that much closer. */
  private advance(axis: Axis, scale: number, h: number, tremor: number): number {
    axis.velocity *= scale;
    const shake = (gaussian(this.random) * tremor - axis.tremor) * blend(25, h);
    axis.tremor += shake;
    const delta = axis.velocity * h;
    axis.goal -= delta;
    axis.lead -= delta;
    return delta + shake;
  }
}
