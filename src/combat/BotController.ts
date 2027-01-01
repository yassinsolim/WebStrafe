import { Vector3 } from 'three';
import type { CollisionAdapter } from '../world/CollisionWorld';
import { MovementController } from '../movement/MovementController';
import type { MovementMode } from '../movement/types';
import { BotAim, type BotAimParams } from './BotAim';
import {
  isWithinBotVisualFov,
  wrapBotAngle,
  type BotPerception,
} from './BotPerception';
import { BOT_WEAPON } from './BotSpawn';
import { gaussian } from './Inaccuracy';
import { weaponMaxSpeed } from './weapons';
import { STAND_EYE_HEIGHT } from '../movement/hull';

export type { BotPerception } from './BotPerception';

/** applyLookDelta maps deltaX to a yaw change of `-deltaX * 0.0022 * sensitivity`. */
const LOOK_YAW_SCALE = 0.0022;
/** Eye height above feet (the standing cs2 eye, like MovementController). */
const EYE_HEIGHT = STAND_EYE_HEIGHT;
/** Aim at roughly the target's upper body. */
const AIM_HEIGHT = 1.2;
/** First round lands into nearby cover beside the player before follow-up taps. */
const OPENING_WARNING_MISS_LATERAL = 2.4;
/** Keep the two follow-up rounds in the torso capsule, never the head band. */
const OPENING_BODY_AIM_DROP = 0.35;

export interface BotMovementState {
  feet: Vector3;
  yawRad: number;
  pitchRad: number;
  horizontalSpeed: number;
  grounded: boolean;
  /** Current movement mode from the physics core. Defaults to 'ground'. */
  mode?: MovementMode;
  /** Auto-surf hint from the physics core (which strafe key maintains surf). */
  recommendedStrafe?: 'A' | 'D' | 'NONE';
  /** Horizontal velocity components, used to air-strafe along the ramp. */
  velX?: number;
  velZ?: number;
  /** Side the bot is strafing to: -1, 0 or 1. */
  strafe?: number;
}

export interface BotDecision {
  forwardMove: number;
  sideMove: number;
  jump: boolean;
  /** Turn that would put the view on target, in radians. {@link BotAim} limits how fast it gets there. */
  yawError: number;
  pitchError: number;
  /** True when aimed at the target, within range, and clear to shoot. */
  fire: boolean;
}

export interface BotParams extends BotAimParams {
  /** Stop advancing once within this horizontal distance of the target. */
  stopDistance: number;
  /** Below this horizontal speed while grounded, hop to unstick. */
  stuckSpeed: number;
  /** Only shoot when the target is within this 3D distance. */
  engageRange: number;
  /** Maximum firing error in radians; distance also caps it to a 14 cm aim window. */
  fireAngleTol: number;
  /**
   * Visible staging time before the bot begins tracking or moving. This is
   * separate from reactionDelaySec: players first get a readable settled target,
   * then see the bot acquire them before it can fire.
   */
  acquisitionGraceSec: number;
  /**
   * Human-like reaction time: a bot must have kept its target in engage range
   * for at least this long before it is allowed to fire. Prevents the
   * spawn-camping instakill where a freshly spawned bot lands a shot on the
   * very first frame it sees you.
   */
  reactionDelaySec: number;
  /**
   * Median time to notice a target that comes into view. Each sighting draws its own
   * from a log-normal distribution; until then the bot acts as if it had seen nothing.
   */
  noticeSec: number;
  /**
   * Angular aim inaccuracy (radians). The bot aims at a point that wanders
   * around the true target within roughly this cone, so it is not a
   * pixel-perfect aimbot: it drifts, over/under-shoots, and misses like a human.
  * The wander is smoothed over time and scales with distance, capped at a
  * 20 cm standard-deviation amplitude so long shots remain useful.
   */
  aimWanderRad: number;
  /**
   * Trigger discipline: a bot fires in short bursts, then holds fire. Together
   * with the wander + reaction delay this keeps bots from being a continuous
   * hitscan stream that melts you the instant you're in view.
   */
  burstDurationSec: number;
  /** How long the bot holds fire between bursts. */
  burstCooldownSec: number;
  /** Minimum time between committed shots. */
  tapIntervalSec: number;
  /** Median length of one strafe before changing direction. */
  strafeLegSec: number;
  /** How long the bot holds the corner a target left by before going there. */
  holdSec: number;
  /** Sideways share of the walk to the last known position, 0 to 1. */
  flank: number;
  /** How long a target is remembered after the last sight or sound of it. */
  memorySec: number;
}

export const DEFAULT_BOT_PARAMS: BotParams = {
  turnRateRadPerSec: 3.2,
  stopDistance: 13,
  stuckSpeed: 0.6,
  engageRange: 110,
  fireAngleTol: 0.05, // ~3 degrees
  acquisitionGraceSec: 0.85,
  reactionDelaySec: 1.4,
  noticeSec: 0,
  flickBaseSec: 0.09,
  flickPerBitSec: 0.07,
  flickError: 0.08,
  aimWanderRad: 0.0075,
  // One AWP shot per burst, then the bolt cycle: a shot every 1.6 s. With
  // BOT_DAMAGE_SCALE that keeps a bot a threat without a hitscan damage dump.
  burstDurationSec: 1.05,
  burstCooldownSec: 0.55,
  tapIntervalSec: 1.6,
  strafeLegSec: 0.9,
  holdSec: 0,
  flank: 0,
  memorySec: 10,
};

const NOTICE_SPREAD = 0.2;
const NOTICE_MIN_SEC = 0.15;
const NOTICE_MAX_SEC = 0.5;
/** Bots stop strafing this long before they can fire, like a player steadying a shot. */
const PLANT_SEC = 0.22;
/** Close enough to the last known position to look around. */
const SEARCH_RADIUS = 2;
/** Flanking ends here and the bot walks straight in. */
const FLANK_MIN_DISTANCE = 5;
const STUCK_SEC = 0.3;
const SIDESTEP_SEC = 0.8;
/** How far back the remembered vantage point trails the bot. */
const VANTAGE_SEC = 0.4;

/**
 * Advances a bounded Ornstein-Uhlenbeck aim offset. The innovation term uses
 * sqrt(1 - decay²), giving the same steady-state variance at 30, 60, or 120 Hz.
 */
export function advanceBotAimWander(
  current: Vector3,
  amplitude: number,
  dt: number,
  random: () => number = Math.random,
): Vector3 {
  const safeDt = Math.max(0, dt);
  const decay = Math.exp(-safeDt * 1.6);
  const innovation = Math.sqrt(Math.max(0, 1 - decay * decay));
  const limit = Math.max(0, amplitude) * 2;
  const next = (value: number, scale: number) => Math.max(
    -limit * scale,
    Math.min(
      limit * scale,
      value * decay + gaussian(random) * amplitude * scale * innovation,
    ),
  );
  current.set(
    next(current.x, 1),
    next(current.y, 0.5),
    next(current.z, 1),
  );
  return current;
}

/**
 * Pure bot AI: given the bot's movement state and what it perceives, decide the
 * movement input, how far off target the view is, and whether to fire.
 * No physics, no MovementController — fully deterministic and unit-testable.
 */
export function decideBotInput(
  state: BotMovementState,
  perception: BotPerception,
  params: BotParams,
): BotDecision {
  if (!perception.targetFeet) {
    const jump = state.grounded && state.horizontalSpeed < params.stuckSpeed;
    return { forwardMove: 0, sideMove: 0, jump, yawError: 0, pitchError: 0, fire: false };
  }

  // Aim from the bot's eye at the target's upper body.
  const eyeY = state.feet.y + EYE_HEIGHT;
  const ax = perception.targetFeet.x - state.feet.x;
  const ay = perception.targetFeet.y + AIM_HEIGHT - eyeY;
  const az = perception.targetFeet.z - state.feet.z;
  const horizDist = Math.hypot(ax, az);
  const dist3D = Math.hypot(ax, ay, az);

  // Aim error toward the true target — drives the fire decision regardless of
  // how the bot is steering (so it never fires while surfing away from you).
  let yawErr = 0;
  let pitchErr = 0;
  if (horizDist > 1e-3) {
    const desiredYaw = Math.atan2(-ax, -az);
    const desiredPitch = Math.atan2(ay, horizDist);
    yawErr = wrapBotAngle(desiredYaw - state.yawRad);
    pitchErr = desiredPitch - state.pitchRad;
  }

  const fireTolerance = Math.min(params.fireAngleTol, Math.atan2(0.14, Math.max(1, dist3D)));
  const fire =
    perception.targetVisible !== false
    && dist3D <= params.engageRange
    && Math.abs(yawErr) <= fireTolerance
    && Math.abs(pitchErr) <= fireTolerance;

  const mode = state.mode ?? 'ground';

  let forwardMove = 0;
  let sideMove = 0;
  let yawError = yawErr;
  let pitchError = pitchErr;
  let jump = false;

  if (mode === 'surf') {
    // --- On a ramp: actually surf. Real surfers hold one strafe key and keep
    // the view swinging along their velocity, which air-accelerates them along
    // the ramp. We follow the physics core's own auto-surf hint for the strafe
    // key, steer the view along velocity, and bias slightly toward the target so
    // the bot rides the ramp down the map with you.
    const velX = state.velX ?? 0;
    const velZ = state.velZ ?? 0;
    const speed = Math.hypot(velX, velZ);
    const velYaw = speed > 0.5 ? Math.atan2(-velX, -velZ) : state.yawRad;
    const targetYaw = Math.atan2(-ax, -az);
    const towardTarget = wrapBotAngle(targetYaw - velYaw);
    const desiredYaw = velYaw + Math.max(-0.5, Math.min(0.5, towardTarget)) * 0.3;
    yawError = wrapBotAngle(desiredYaw - state.yawRad);
    pitchError = -state.pitchRad; // ease pitch to level

    if (state.recommendedStrafe === 'A') {
      sideMove = -1;
    } else if (state.recommendedStrafe === 'D') {
      sideMove = 1;
    } else {
      const rightX = Math.cos(velYaw);
      const rightZ = -Math.sin(velYaw);
      sideMove = ax * rightX + az * rightZ >= 0 ? 1 : -1;
    }
  } else if (mode === 'air') {
    // --- Free air (between ramps / dropping in): DON'T circle-strafe for speed
    // — that just flings the bot off the map. Face the target and drift toward
    // it with capped air control (only when roughly facing it, so it doesn't
    // sail the wrong way while turning around), like a player dropping in.
    const facing = Math.abs(yawErr) < Math.PI / 2;
    forwardMove = facing && horizDist > params.stopDistance ? 1 : 0;
  } else {
    // --- Grounded: seek the target and aim at it.
    const facing = Math.abs(yawErr) < Math.PI / 2;
    const visible = perception.targetVisible === true;
    const distance = visible ? params.stopDistance : perception.targetVisible === false ? 1.5 : params.stopDistance;
    forwardMove = facing && horizDist > distance ? 1 : 0;
    if (visible && facing) {
      if (horizDist < params.stopDistance * 0.55) forwardMove = -0.55;
      sideMove = (state.strafe ?? 1) * 0.65;
    }
    jump = state.grounded && (forwardMove !== 0 || sideMove !== 0) && state.horizontalSpeed < params.stuckSpeed;
  }

  return { forwardMove, sideMove, jump, yawError, pitchError, fire };
}

/**
 * Drives a headless {@link MovementController} with {@link decideBotInput}. Runs
 * server-side against the real map {@link CollisionAdapter}, so bots move on real
 * geometry (and surf ramps under gravity) — they never noclip.
 */
export class BotController {
  private readonly movement = new MovementController();
  private readonly params: BotParams;
  private wantsFire = false;
  private readonly aimTarget = new Vector3();
  private hasAimTarget = false;
  /** How long the current target has been continuously within engage range. */
  private targetSeenSec = 0;
  /** Initial visible hold before tracking starts; reset on a fresh engagement. */
  private acquisitionSeenSec = 0;
  private engagementReleased = false;
  /** Smoothly-drifting world-space aim offset that makes the bot miss like a human. */
  private readonly aimWander = new Vector3();
  private readonly perturbedTarget = new Vector3();
  /** Accepted rounds in this visible engagement; drives the fair opening cadence. */
  private openingShotsFired = 0;
  /** Trigger discipline: seconds spent in the current burst, and cooldown left. */
  private burstActiveSec = 0;
  private burstCooldownSec = 0;
  /** Recoil-settle delay after the arena accepts a shot. */
  private tapCooldownSec = 0;
  /** How long the bot has been plummeting (airborne, little horizontal speed). */
  private fallingSec = 0;
  /** Stable target identity used to reset reaction and trigger state on switches. */
  private targetId: string | null = null;
  private readonly aim: BotAim;
  /** Time the target has been in view, and the time this sighting takes to notice. */
  private sightSec = 0;
  private noticeDelaySec = 0;
  private inSight = false;
  /** Where the bot thinks its target is, and how long it has been out of sight. */
  private readonly believedFeet = new Vector3();
  private hiddenSec = 0;
  /** True after losing track of someone: the bot looks around instead of standing still. */
  private alert = false;
  private strafe = 1;
  private strafeLeftSec = 0;
  private flankSide = 1;
  /** Which side blocks the view, learned on losing sight of the target, and where the bot could still see from. */
  private coverSide = 0;
  private readonly vantage = new Vector3();
  private searchYaw: number | null = null;
  private searchCentreYaw = 0;
  private searchLeftSec = 0;
  private stuckSec = 0;
  /** Time left walking around whatever blocked the way. */
  private sidestepSec = 0;

  constructor(
    spawn: Vector3,
    yawDeg = 0,
    params: BotParams = DEFAULT_BOT_PARAMS,
    private readonly random: () => number = Math.random,
  ) {
    this.params = params;
    this.aim = new BotAim(params, random);
    this.strafe = this.random() < 0.5 ? -1 : 1;
    // the cs2 speed of a player holding the same gun
    this.movement.setMaxSpeedCap(weaponMaxSpeed(BOT_WEAPON));
    this.movement.reset(spawn, yawDeg);
  }

  respawn(spawn: Vector3, yawDeg = 0): void {
    this.movement.reset(spawn, yawDeg);
    this.resetEngagement();
    this.fallingSec = 0;
  }

  /** Drops all target/reaction/trigger state without disturbing movement. */
  resetEngagement(): void {
    this.wantsFire = false;
    this.hasAimTarget = false;
    this.targetSeenSec = 0;
    this.acquisitionSeenSec = 0;
    this.engagementReleased = false;
    this.openingShotsFired = 0;
    this.aimWander.set(0, 0, 0);
    this.burstActiveSec = 0;
    this.burstCooldownSec = 0;
    this.tapCooldownSec = 0;
    this.targetId = null;
    this.alert = false;
    this.coverSide = this.sidestepSec = 0;
    this.aim.reset();
    this.loseSight();
  }

  private loseSight(): void {
    this.inSight = false;
    this.sightSec = this.noticeDelaySec = this.hiddenSec = 0;
    this.searchYaw = null;
  }

  /** Starts a human-readable recoil-settle delay after an accepted shot. */
  onShotFired(): void {
    this.openingShotsFired += 1;
    this.tapCooldownSec = this.params.tapIntervalSec;
    this.wantsFire = false;
  }

  getFeet(): Vector3 {
    return this.movement.getFeetPosition();
  }

  getCameraPosition(): Vector3 {
    return this.movement.getCameraPosition();
  }

  getYawRad(): number {
    return this.movement.getYawRad();
  }

  getPitchRad(): number {
    return this.movement.getPitchRad();
  }

  getVelocity(): Vector3 {
    return this.movement.getVelocity();
  }

  getForwardVector(): Vector3 {
    return this.movement.getForwardVector();
  }

  /** True if the last tick decided to shoot (subject to a server LOS check). */
  wantsToFire(): boolean {
    return this.wantsFire;
  }

  /** The world-space point the bot is shooting at (its target's upper body). */
  getAimTarget(): Vector3 | null {
    return this.hasAimTarget ? this.aimTarget.clone() : null;
  }

  /** Exposes the player-visible first-engagement phase for deterministic parity tests. */
  getEngagementPhase(): 'holding' | 'reacting' | 'engaged' {
    if (!this.engagementReleased) {
      return 'holding';
    }
    return this.targetSeenSec < this.params.reactionDelaySec ? 'reacting' : 'engaged';
  }

  /**
   * True when the bot has been in free-fall ('air' mode — neither grounded nor
   * surfing a ramp) long enough that it has clearly dropped off the map rather
   * than surfing down it. A genuine surf descent stays in 'surf' mode, so it
   * never trips this; only a bot that sailed off into the void does.
   */
  hasFallenOff(): boolean {
    return this.fallingSec >= BotController.FALL_TIMEOUT_SEC;
  }

  private static readonly FALL_TIMEOUT_SEC = 5;

  /** Advances the bot one fixed step toward (and aiming at) its target. */
  tick(dt: number, world: CollisionAdapter, perception: BotPerception): void {
    this.tapCooldownSec = Math.max(0, this.tapCooldownSec - Math.max(0, dt));
    const nextTargetId = perception.targetFeet
      ? perception.targetId ?? '__anonymous-target__'
      : null;
    if (nextTargetId !== this.targetId) {
      this.alert = this.engagementReleased || this.alert;
      this.targetId = nextTargetId;
      this.loseSight();
      this.targetSeenSec = 0;
      this.acquisitionSeenSec = 0;
      this.engagementReleased = false;
      this.openingShotsFired = 0;
      this.aimWander.set(0, 0, 0);
      this.burstActiveSec = 0;
      this.burstCooldownSec = 0;
      this.tapCooldownSec = 0;
      this.wantsFire = false;
    }

    const debug = this.movement.getDebugState();
    const horizontalSpeed = Math.hypot(debug.velocity.x, debug.velocity.z);
    const safeDt = Math.max(0, dt);
    this.watchForTarget(perception, safeDt);

    if (!this.engagementReleased) {
      const feet = this.movement.getFeetPosition();
      const acquisitionVisible = perception.targetFeet !== null
        && perception.targetVisible !== false
        && feet.distanceTo(perception.targetFeet) <= this.params.engageRange
        && isWithinBotVisualFov(feet, this.movement.getYawRad(), perception.targetFeet);
      this.acquisitionSeenSec = acquisitionVisible
        ? this.acquisitionSeenSec + safeDt
        : 0;
      // Only a first encounter is staged. A bot already on the alert just has to notice.
      const holdSec = (this.alert ? 0 : this.params.acquisitionGraceSec) + this.noticeDelaySec;
      if (this.acquisitionSeenSec < holdSec) {
        // Keep gravity/collision live while visibly staged; this is a finite
        // neutral settle, not a frozen or inspector-only bot.
        this.wantsFire = false;
        this.hasAimTarget = false;
        this.targetSeenSec = 0;
        this.aimWander.multiplyScalar(Math.exp(-safeDt * 3));
        const inAir = debug.movementMode === 'air';
        this.fallingSec = inAir ? this.fallingSec + safeDt : 0;
        this.lookWhileHolding(perception, acquisitionVisible, safeDt);
        this.movement.tick(
          dt,
          {
            forwardMove: 0,
            sideMove: 0,
            jumpPressed: false,
            jumpHeld: false,
          },
          world,
        );
        return;
      }
      this.engagementReleased = true;
    }

    // A target that is back in view but not noticed yet is still where it was last seen.
    const noticed = this.inSight && this.sightSec >= this.noticeDelaySec;
    if (noticed || !this.inSight) {
      if (perception.targetFeet) this.believedFeet.copy(perception.targetFeet);
    }
    const known: BotPerception = this.inSight && !noticed
      ? { ...perception, targetFeet: this.believedFeet, targetVisible: false }
      : perception;

    // Each fresh visible engagement opens with one deliberately lateral
    // warning round. In the practice lane it resolves into the orange cover,
    // then two center-mass taps provide a readable nonfatal/fatal sequence.
    // Later rounds return to smooth imperfect wander. Breaking LOS resets this
    // cadence, so a peek always earns the same fair warning.
    let aimPerception = known;
    if (known.targetFeet && known.targetVisible !== false) {
      this.perturbedTarget.copy(known.targetFeet);
      if (this.openingShotsFired === 0 && known.targetVisible === true) {
        const feet = this.movement.getFeetPosition();
        const dx = known.targetFeet.x - feet.x;
        const dz = known.targetFeet.z - feet.z;
        const horizontalDistance = Math.hypot(dx, dz);
        if (horizontalDistance > 1e-5) {
          this.perturbedTarget.x -= dz / horizontalDistance * OPENING_WARNING_MISS_LATERAL;
          this.perturbedTarget.z += dx / horizontalDistance * OPENING_WARNING_MISS_LATERAL;
        }
        this.aimWander.multiplyScalar(Math.exp(-Math.max(0, dt) * 5));
      } else if (this.openingShotsFired < 3) {
        this.perturbedTarget.y -= OPENING_BODY_AIM_DROP;
        this.aimWander.multiplyScalar(Math.exp(-Math.max(0, dt) * 5));
      } else {
        const feet = this.movement.getFeetPosition();
        const dist = Math.hypot(
          known.targetFeet.x - feet.x,
          known.targetFeet.y - feet.y,
          known.targetFeet.z - feet.z,
        );
        const amp = Math.min(0.2, Math.tan(this.params.aimWanderRad) * Math.max(dist, 1));
        advanceBotAimWander(this.aimWander, amp, dt, this.random);
        this.perturbedTarget.add(this.aimWander);
      }
      aimPerception = { ...known, targetFeet: this.perturbedTarget };
    } else {
      // Keep pursuing only the remembered point while hidden. Existing visual
      // error decays; no fresh noise or hidden live coordinates enter decisions.
      this.aimWander.multiplyScalar(Math.exp(-Math.max(0, dt) * 3));
      if (perception.targetVisible === false) {
        this.openingShotsFired = 0;
      }
    }

    this.pickStrafe(safeDt);
    const decision = decideBotInput(
      {
        feet: this.movement.getFeetPosition(),
        yawRad: this.movement.getYawRad(),
        pitchRad: this.movement.getPitchRad(),
        horizontalSpeed,
        grounded: debug.grounded,
        mode: debug.movementMode,
        recommendedStrafe: debug.recommendedStrafe,
        velX: debug.velocity.x,
        velZ: debug.velocity.z,
        strafe: this.strafe,
      },
      aimPerception,
      this.params,
    );
    if (debug.movementMode === 'ground') {
      this.moveOnFoot(decision, known, horizontalSpeed, safeDt);
    } else {
      this.stuckSec = 0;
    }

    // Track sustained free-fall: continuous time in 'air' (neither grounded nor
    // surfing a ramp) means the bot has dropped off the map rather than surfing
    // it — a real surf descent stays in 'surf' mode (or only brief air hops
    // between ramps). Reset the timer whenever it touches ground or a ramp.
    const inAir = debug.movementMode === 'air';
    this.fallingSec = inAir ? this.fallingSec + dt : 0;

    this.turn(safeDt, decision.yawError, decision.pitchError);
    this.movement.tick(
      dt,
      {
        forwardMove: decision.forwardMove,
        sideMove: decision.sideMove,
        jumpPressed: decision.jump,
        jumpHeld: decision.jump,
      },
      world,
    );

    this.wantsFire = decision.fire && this.aim.steady;
    if (perception.targetFeet) {
      const tx = perception.targetFeet.x - this.movement.getFeetPosition().x;
      const ty = perception.targetFeet.y + AIM_HEIGHT - (this.movement.getFeetPosition().y + EYE_HEIGHT);
      const tz = perception.targetFeet.z - this.movement.getFeetPosition().z;
      const inRange = Math.hypot(tx, ty, tz) <= this.params.engageRange;
      const visible = perception.targetVisible !== false;
      const inFov = isWithinBotVisualFov(
        this.movement.getFeetPosition(),
        this.movement.getYawRad(),
        perception.targetFeet,
      );
      this.targetSeenSec = inRange && visible && inFov
        ? this.targetSeenSec + dt
        : 0;
      this.aimTarget.set(
        perception.targetFeet.x,
        perception.targetFeet.y + AIM_HEIGHT,
        perception.targetFeet.z,
      );
      this.hasAimTarget = true;
    } else {
      this.targetSeenSec = 0;
      this.hasAimTarget = false;
    }
    // Hold fire until the target has been in view for the reaction delay, so a
    // just-spawned bot can't headshot you on the first frame.
    if (!noticed || this.targetSeenSec < this.params.reactionDelaySec) {
      this.wantsFire = false;
    }

    // Trigger discipline: a burst is a short window containing deliberate taps,
    // followed by a longer cooldown. The tap cooldown is started only after the
    // authoritative arena accepts a shot via onShotFired().
    if (this.burstCooldownSec > 0) {
      this.burstCooldownSec = Math.max(0, this.burstCooldownSec - dt);
      this.wantsFire = false;
      this.burstActiveSec = 0;
    } else if (this.wantsFire) {
      this.burstActiveSec += dt;
      if (this.burstActiveSec >= this.params.burstDurationSec) {
        this.burstCooldownSec = this.params.burstCooldownSec;
        this.burstActiveSec = 0;
        this.wantsFire = false;
      } else if (this.tapCooldownSec > 0) {
        this.wantsFire = false;
      }
    } else {
      this.burstActiveSec = Math.max(0, this.burstActiveSec - dt);
    }
  }

  private pickStrafe(dt: number): void {
    this.strafeLeftSec -= dt;
    if (this.strafeLeftSec > 0) return;
    // Mostly a change of side, now and then a pause or a second step the same way.
    const roll = this.random();
    if (this.strafe === 0) this.strafe = roll < 0.5 ? -1 : 1;
    else if (roll < 0.75) this.strafe = -this.strafe;
    else if (roll < 0.85) this.strafe = 0;
    this.strafeLeftSec = this.params.strafeLegSec * Math.exp(0.35 * gaussian(this.random))
      * (this.strafe === 0 ? 0.4 : 1);
  }

  /** Adjusts a walking decision: plant for a shot, hold or search the last known position, hop when stuck. */
  private moveOnFoot(decision: BotDecision, known: BotPerception, speed: number, dt: number): void {
    if (known.targetFeet && known.targetVisible === true) {
      const wait = Math.max(
        this.tapCooldownSec,
        this.burstCooldownSec,
        this.params.reactionDelaySec - this.targetSeenSec,
      );
      // Hold a re-peek until the first shot, rather than walk back into cover.
      const peeking = this.openingShotsFired === 0 && this.coverSide !== 0;
      if (wait <= PLANT_SEC || peeking) decision.sideMove = decision.forwardMove = 0;
    } else if (known.targetFeet && known.targetVisible === false) {
      const feet = this.movement.getFeetPosition();
      const distance = Math.hypot(known.targetFeet.x - feet.x, known.targetFeet.z - feet.z);
      if (distance <= SEARCH_RADIUS) {
        decision.forwardMove = 0;
        this.aimAtSearch(decision, dt);
      } else if (this.hiddenSec < this.params.holdSec) {
        // Jiggle on the spot, which re-peeks the corner.
        decision.forwardMove = 0;
        decision.sideMove = this.strafe * 0.5;
      } else if (this.sidestepSec > 0) {
        decision.sideMove = this.flankSide;
        this.sidestepSec = Math.max(0, this.sidestepSec - dt);
      } else if (distance > FLANK_MIN_DISTANCE && decision.forwardMove > 0) {
        decision.sideMove = this.flankSide * this.params.flank;
      }
    }

    const moving = decision.forwardMove !== 0 || decision.sideMove !== 0;
    this.stuckSec = moving && speed < this.params.stuckSpeed ? this.stuckSec + dt : 0;
    decision.jump = false;
    if (this.stuckSec < STUCK_SEC) return;
    // Walk around it first. If that is blocked too, hop, then try the other side.
    this.stuckSec = 0;
    if (known.targetVisible === false && this.sidestepSec === 0) {
      this.sidestepSec = SIDESTEP_SEC;
    } else {
      this.sidestepSec = 0;
      this.flankSide = -this.flankSide;
      decision.jump = true;
    }
  }

  private watchForTarget(perception: BotPerception, dt: number): void {
    const visible = perception.targetFeet !== null && perception.targetVisible !== false;
    if (!visible) {
      if (this.inSight) {
        const yaw = this.movement.getYawRad();
        const moved = this.movement.getFeetPosition().sub(this.vantage);
        const sideways = moved.x * Math.cos(yaw) - moved.z * Math.sin(yaw);
        this.coverSide = Math.abs(sideways) > 0.05 ? Math.sign(sideways) : 0;
        this.flankSide = -this.coverSide || (this.random() < 0.5 ? -1 : 1);
        this.sidestepSec = SIDESTEP_SEC;
        this.loseSight();
      }
      this.hiddenSec += dt;
      return;
    }
    const feet = this.movement.getFeetPosition();
    if (!this.inSight) {
      this.vantage.copy(feet);
      this.loseSight();
      this.inSight = true;
      if (this.params.noticeSec > 0) {
        const delay = this.params.noticeSec * Math.exp(NOTICE_SPREAD * gaussian(this.random));
        this.noticeDelaySec = Math.max(NOTICE_MIN_SEC, Math.min(NOTICE_MAX_SEC, delay));
      }
    }
    this.vantage.lerp(feet, 1 - Math.exp(-dt / VANTAGE_SEC));
    this.sightSec += dt;
  }

  /** Not fighting yet: turn to footsteps, look around after losing someone, otherwise stay put. */
  private lookWhileHolding(perception: BotPerception, targetInView: boolean, dt: number): void {
    const feet = this.movement.getFeetPosition();
    if (perception.targetFeet && perception.targetVisible === false) {
      const dx = perception.targetFeet.x - feet.x;
      const dz = perception.targetFeet.z - feet.z;
      this.searchYaw = null;
      this.turn(dt, wrapBotAngle(Math.atan2(-dx, -dz) - this.movement.getYawRad()), -this.movement.getPitchRad());
    } else if (this.alert && !targetInView) {
      const look = { yawError: 0, pitchError: 0 };
      this.aimAtSearch(look, dt);
      this.turn(dt, look.yawError, look.pitchError);
    } else {
      this.aim.rest(dt);
      this.applyAim();
    }
  }

  /** Glances from side to side around the direction the bot faced when it started looking. */
  private aimAtSearch(look: Pick<BotDecision, 'yawError' | 'pitchError'>, dt: number): void {
    const yaw = this.movement.getYawRad();
    this.searchLeftSec -= dt;
    if (this.searchYaw === null || this.searchLeftSec <= 0) {
      if (this.searchYaw === null) this.searchCentreYaw = yaw;
      this.searchYaw = this.searchCentreYaw + (this.random() * 2 - 1) * 1.4;
      this.searchLeftSec = 0.7 + this.random() * 0.9;
    }
    look.yawError = wrapBotAngle(this.searchYaw - yaw);
    look.pitchError = -this.movement.getPitchRad();
  }

  private turn(dt: number, yawError: number, pitchError: number): void {
    this.aim.step(dt, this.movement.getYawRad(), this.movement.getPitchRad(), yawError, pitchError);
    this.applyAim();
  }

  private applyAim(): void {
    const { yawDelta, pitchDelta } = this.aim;
    if (yawDelta !== 0 || pitchDelta !== 0) {
      this.movement.applyLookDelta(-yawDelta / LOOK_YAW_SCALE, -pitchDelta / LOOK_YAW_SCALE, 1);
    }
  }
}
