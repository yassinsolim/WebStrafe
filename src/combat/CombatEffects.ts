import {
  AdditiveBlending,
  Color,
  SpriteMaterial,
  Object3D,
  Scene,
  Sprite,
  Vector2,
  Vector3,
  type DataTexture,
} from 'three';
import type { FirearmId as GunId } from './FirearmTiming';
import { ImpactDecals } from './ImpactDecals';
import type { QualityPreset } from '../render/quality';
import { EFFECTS_LAYER, onEffectsLayer } from '../render/layers';
import type { SurfaceKind } from '../render/worldMaterials';
import type { SurfaceHit } from '../world/SurfaceProbe';
import { EffectPool } from './effects/EffectPool';
import { createFlashSprite, MuzzleFlash } from './effects/MuzzleFlash';
import { TracerRibbon } from './effects/TracerRibbon';
import { ParticleBurst, type BurstStyle, type Particle } from './effects/ParticleBurst';
import { createFlashTexture, createFlameTexture, createPopTexture, createPuffTexture } from './effects/textures';

export interface ShotEffectRequest {
  weaponId: GunId;
  from: Vector3;
  to: Vector3;
  nowMs: number;
  impactNormal?: Vector3;
  /**
   * What `to` landed on: world geometry gets a bullet hole and a dust puff, a
   * server-confirmed player endpoint a blood puff (with `impactEffects` on).
   */
  impactKind?: 'world' | 'player';
  /** Remote effects receive a modest readability boost at world distance. */
  remote?: boolean;
  /** Causative kill cue persists through the delayed death presentation. */
  fatal?: boolean;
}

export interface CombatEffectsOptions {
  /** bullet holes, sparks, dust, smoke and blood; off keeps tracers, flashes and impact flashes */
  impactEffects?: boolean;
  /**
   * Real muzzle socket of the local first-person gun, in the space of the
   * viewmodel layer's world (the layer passed as `localMuzzleParent`). Null
   * falls back to the fixed camera-space anchors.
   */
  getLocalMuzzleWorldPosition?: (weapon: GunId) => Vector3 | null;
  /**
   * World point where a local tracer starts: on the line from the eye through
   * the drawn muzzle, so the streak leaves the gun on screen even though the
   * viewmodel has its own fov.
   */
  getLocalTracerOrigin?: (weapon: GunId) => Vector3 | null;
  /** what the round hit, from the render mesh around the impact; null falls back to the request */
  resolveSurface?: (point: Vector3, direction: Vector3) => SurfaceHit | null;
  /** 0 (deep shade) .. 1 (full sun) at a point, so dust in the shade doesn't glow */
  lightAt?: (point: Vector3) => number;
  /** a local shot flashed, for the viewmodel and world flash lights */
  onLocalMuzzleFlash?: (weapon: GunId, nowMs: number) => void;
  /** random source for decal spin and particles */
  random?: () => number;
}

/** bullet hole size per weapon, metres (visual choice, .50 AE and .338 read larger than life) */
export const DECAL_SIZE_M: Readonly<Record<GunId, number>> = {
  deagle: 0.07,
  awp: 0.09,
};

interface ShotEffectProfile {
  tracerColor: number;
  /** the halo around the core */
  tracerGlow: number;
  /** hdr multiplier on the tracer, bloom turns it into the glow */
  tracerIntensity: number;
  /** metres of bright streak, the shortest a local one gets */
  tracerLength: number;
  /** a local streak grows with the shot distance up to this */
  tracerMaxLength: number;
  /** world width of the ribbon, metres */
  tracerWidth: number;
  tracerMinPixels: number;
  /** how fast the streak crosses the screen, m/s */
  tracerSpeed: number;
  /** shortest time a local tracer object lives */
  tracerMs: number;
  /** how long the path behind the round stays visible: it cools within a few frames */
  wakeMs: number;
  /** what is left of that path once it cooled: heat haze, 0 = none */
  hazeStrength: number;
  flashColor: number;
  flashIntensity: number;
  flashScale: number;
  flashMs: number;
  impactColor: number;
  impactScale: number;
  impactMs: number;
}

interface ActiveEffect {
  object: Object3D;
  parent: Object3D;
  bornMs: number;
  lifetimeMs: number;
  baseOpacity: number;
  holdRatio: number;
  fadePower: number;
  remote: boolean;
  preserveOnDeath?: boolean;
  setOpacity(opacity: number, ageMs: number): void;
  /** puts the object back in its pool */
  release(): void;
}

/**
 * Remote rounds cross the whole distance in `travelMs` no matter how far,
 * so a shot at you is a fast streak with its endpoint cue right behind it.
 */
export const REMOTE_SHOT_EFFECTS = {
  deagle: {
    tracerLength: 2.6,
    tracerMs: 120,
    travelMs: 45,
    muzzleMs: 75,
    impactMs: 380,
    fatalTracerMs: 160,
    fatalImpactMs: 620,
  },
  awp: {
    tracerLength: 5.2,
    tracerMs: 150,
    travelMs: 34,
    muzzleMs: 90,
    impactMs: 420,
    fatalTracerMs: 190,
    fatalImpactMs: 700,
  },
} as const satisfies Readonly<Record<GunId, {
  tracerLength: number;
  tracerMs: number;
  travelMs: number;
  muzzleMs: number;
  impactMs: number;
  fatalTracerMs: number;
  fatalImpactMs: number;
}>>;

export const SHOT_EFFECT_PROFILES: Readonly<Record<GunId, ShotEffectProfile>> = {
  deagle: {
    tracerColor: 0xffd9a0,
    tracerGlow: 0xff8a2a,
    tracerIntensity: 5,
    tracerLength: 3.2,
    tracerMaxLength: 14,
    tracerWidth: 0.006,
    tracerMinPixels: 2.2,
    tracerSpeed: 950,
    tracerMs: 90,
    wakeMs: 120,
    hazeStrength: 0,
    flashColor: 0xffa94e,
    flashIntensity: 9,
    flashScale: 0.075,
    flashMs: 58,
    impactColor: 0xffd29a,
    impactScale: 0.1,
    impactMs: 180,
  },
  awp: {
    tracerColor: 0xffdfb0,
    tracerGlow: 0xff9436,
    tracerIntensity: 7,
    tracerLength: 6.5,
    tracerMaxLength: 24,
    tracerWidth: 0.009,
    tracerMinPixels: 2.8,
    tracerSpeed: 1500,
    tracerMs: 110,
    wakeMs: 520,
    hazeStrength: 0.1,
    flashColor: 0xffae58,
    flashIntensity: 11,
    flashScale: 0.13,
    flashMs: 70,
    impactColor: 0xfff0c8,
    impactScale: 0.13,
    impactMs: 220,
  },
};

/** shortest flight of a local round, so a wall at arm's length still shows the streak */
const LOCAL_MIN_TRAVEL_MS = 14;

/** the glowing path loses two thirds of its light in this time */
const WAKE_COOL_MS = 45;

const LOCAL_MUZZLE_ANCHORS: Readonly<Record<GunId, readonly [number, number, number]>> = {
  deagle: [0.075, -0.065, -0.46],
  awp: [0.11, -0.095, -0.5],
};

interface SurfaceLook {
  sparks: number;
  /** how long they fly, 1 = a glance off stone */
  sparkLife: number;
  dust: number;
  debris: number;
  dustColor: [number, number, number];
  debrisColor: [number, number, number];
}

/** what a hit throws up, per surface */
const SURFACE_LOOKS: Readonly<Record<SurfaceKind, SurfaceLook>> = {
  metal: { sparks: 24, sparkLife: 1.6, dust: 3, debris: 0, dustColor: [0.46, 0.46, 0.47], debrisColor: [0.2, 0.2, 0.21] },
  // powder is paler than the wall it came out of, so the puff reads against it
  concrete: { sparks: 11, sparkLife: 1, dust: 13, debris: 10, dustColor: [0.98, 0.95, 0.89], debrisColor: [0.36, 0.35, 0.33] },
  stone: { sparks: 13, sparkLife: 1, dust: 14, debris: 12, dustColor: [1.08, 0.92, 0.7], debrisColor: [0.4, 0.3, 0.21] },
  sand: { sparks: 0, sparkLife: 1, dust: 17, debris: 9, dustColor: [1.05, 0.88, 0.63], debrisColor: [0.55, 0.43, 0.28] },
  wood: { sparks: 0, sparkLife: 1, dust: 5, debris: 11, dustColor: [0.5, 0.38, 0.25], debrisColor: [0.3, 0.2, 0.11] },
  glass: { sparks: 8, sparkLife: 1, dust: 3, debris: 9, dustColor: [0.7, 0.75, 0.78], debrisColor: [0.6, 0.7, 0.75] },
  emissive: { sparks: 12, sparkLife: 1.3, dust: 1, debris: 0, dustColor: [0.5, 0.5, 0.5], debrisColor: [0.2, 0.2, 0.2] },
  generic: { sparks: 7, sparkLife: 1, dust: 8, debris: 6, dustColor: [0.6, 0.58, 0.54], debrisColor: [0.33, 0.32, 0.3] },
};

const SPARKS: BurstStyle = { gravity: -9.8, drag: 2.2, stretch: 0.022 };
const DEBRIS: BurstStyle = { gravity: -9.8, drag: 0.7, stretch: 0.004 };
const DUST: BurstStyle = { gravity: -0.35, drag: 4.5, stretch: 0 };
const MUZZLE_SMOKE: BurstStyle = { gravity: 0.25, drag: 2.6, stretch: 0 };
const BLOOD_MIST: BurstStyle = { gravity: -3, drag: 3, stretch: 0 };

const BORE_AXIS = new Vector3(0, 0, -1);

function flashMaterial(color: Color, map: DataTexture): SpriteMaterial {
  return new SpriteMaterial({
    color,
    map,
    transparent: true,
    opacity: 1,
    blending: AdditiveBlending,
    depthWrite: false,
    depthTest: true,
  });
}

/** Weapon-authored world feedback with deterministic expiry and disposal. */
export class CombatEffects {
  private readonly active: ActiveEffect[] = [];

  private readonly flashTexture: DataTexture = createFlashTexture();

  private readonly flameTexture: DataTexture = createFlameTexture();
  private readonly popTexture: DataTexture = createPopTexture();
  private readonly puffTexture: DataTexture = createPuffTexture();
  private readonly decals: ImpactDecals | null;
  private readonly random: () => number;
  private density = 1;
  private readonly resolution = new Vector2(1920, 1080);
  private lastLocalShotMs: number | null = null;

  // every shot draws from these. disposing the last material of a kind makes three.js drop its
  // program and compile it again on the next shot, so nothing is disposed before the effects are
  private readonly sparkBursts = new EffectPool(() => onEffectsLayer(new ParticleBurst(true)), (burst) => burst.dispose());
  private readonly puffBursts = new EffectPool(() => onEffectsLayer(new ParticleBurst(false)), (burst) => burst.dispose());
  private readonly muzzles = new EffectPool(() => new MuzzleFlash(this.flameTexture), (flash) => flash.dispose());
  private readonly pops = new EffectPool(() => onEffectsLayer(createFlashSprite(this.popTexture)), (pop) => pop.material.dispose());
  private readonly tracers = new EffectPool(() => onEffectsLayer(new TracerRibbon(this.resolution)), (tracer) => tracer.dispose());
  /** the particle being written, a burst copies it */
  private readonly particle: Particle = {
    offset: new Vector3(),
    velocity: new Vector3(),
    color: new Color(),
    opacity: 1,
    startSize: 0,
    endSize: 0,
    lifetime: 0,
    seed: 0,
  };

  constructor(
    private readonly scene: Scene,
    private readonly localMuzzleParent: Object3D | null = null,
    private readonly options: CombatEffectsOptions = {},
  ) {
    this.random = options.random ?? Math.random;
    this.decals = options.impactEffects
      ? new ImpactDecals(scene, { random: this.random })
      : null;
  }

  public setQuality(preset: QualityPreset): void {
    this.density = preset.effectDensity;
    this.decals?.setMaxDecals(preset.maxDecals);
  }

  /**
   * one of everything a shot draws, for the loading screen's shader compile. effect
   * materials live as long as their shot, so without a compiled copy that stays
   * around, every lone shot links its programs again. never drawn, nothing to dispose.
   */
  public createWarmUpObjects(): { world: Object3D[]; overlay: Object3D[] } {
    const color = new Color();
    return {
      world: [
        new TracerRibbon(this.resolution),
        new ParticleBurst(true),
        new ParticleBurst(false),
        new Sprite(flashMaterial(color, this.flashTexture)),
        new MuzzleFlash(this.flameTexture),
        ...(this.decals ? [this.decals.createMesh()] : []),
      ],
      overlay: [new MuzzleFlash(this.flameTexture), new Sprite(flashMaterial(color, this.flashTexture))],
    };
  }

  /** drawing buffer size, so tracer widths are right in pixels */
  public setResolution(width: number, height: number): void {
    this.resolution.set(Math.max(1, width), Math.max(1, height));
  }

  /**
   * hangs one of every effect in the scenes it is drawn in, so the loading
   * screen's shader compile covers the first shot. the returned call puts them back
   */
  public stageForCompile(): () => void {
    const spark = this.sparkBursts.take();
    const puff = this.puffBursts.take();
    const pop = this.pops.take();
    const tracer = this.tracers.take();
    const worldFlash = this.muzzles.take();
    const ownFlash = this.muzzles.take();
    const staged = [spark, puff, pop, tracer, worldFlash, ownFlash];
    for (const object of staged) object.visible = false;
    this.scene.add(spark, puff, pop, tracer, worldFlash);
    (this.localMuzzleParent ?? this.scene).add(ownFlash);
    this.decals?.spawn(new Vector3(), BORE_AXIS, 0.01, 0);
    return () => {
      for (const object of staged) object.removeFromParent();
      this.sparkBursts.give(spark);
      this.puffBursts.give(puff);
      this.pops.give(pop);
      this.tracers.give(tracer);
      this.muzzles.give(worldFlash);
      this.muzzles.give(ownFlash);
      this.decals?.clear();
    };
  }

  /** birth time of the newest local shot, for frame exact screenshot freezes */
  public getLastLocalShotMs(): number | null {
    return this.lastLocalShotMs;
  }

  public spawnShot(shot: ShotEffectRequest): void {
    const profile = SHOT_EFFECT_PROFILES[shot.weaponId];
    if (!shot.remote) this.lastLocalShotMs = shot.nowMs;
    const direction = shot.to.clone().sub(shot.from);
    const distance = direction.length();
    if (distance < 1e-5) {
      return;
    }
    direction.multiplyScalar(1 / distance);

    // trim stands proud of the collision hull, so the visible hit moves onto the drawn surface
    const surface = this.options.impactEffects && shot.impactKind === 'world' && shot.impactNormal
      ? this.options.resolveSurface?.(shot.to, direction) ?? null
      : null;
    const request = surface ? { ...shot, to: surface.point, impactNormal: surface.normal } : shot;

    const travelMs = this.spawnTracer(request, profile);
    this.spawnMuzzle(request, direction, profile);
    if (request.impactNormal) {
      this.spawnImpact(request, profile);
    }
    if (!this.options.impactEffects) {
      return;
    }
    this.spawnMuzzleSmoke(request, direction);
    const arriveMs = request.nowMs + travelMs;
    if (request.impactKind === 'world' && request.impactNormal) {
      const kind = surface?.kind ?? 'generic';
      this.spawnBulletHole(request.to, request.impactNormal, request.weaponId, request.nowMs, kind);
      const reach = Math.min(3.4, Math.max(1, distance * 0.23));
      this.spawnSurfaceBurst(request.to, request.impactNormal, direction, kind, arriveMs, request.weaponId, reach);
    } else if (request.impactKind === 'player') {
      this.spawnBloodAt(request.to, direction, arriveMs);
    }
  }

  /** pooled bullet hole on world geometry (needs `impactEffects`) */
  public spawnBulletHole(point: Vector3, normal: Vector3, weaponId: GunId, nowMs: number, surface: SurfaceKind = 'generic'): void {
    this.decals?.spawn(point, normal, DECAL_SIZE_M[weaponId], nowMs, surface);
  }

  /** short dust and spark puff where a round hit the world */
  public spawnDust(point: Vector3, normal: Vector3, nowMs: number, surface: SurfaceKind = 'generic'): void {
    this.spawnSurfaceBurst(point, normal, normal.clone().negate(), surface, nowMs, 'deagle', 1);
  }

  /**
   * Blood puff at a server-confirmed player hit. `direction` is the incoming
   * shot; most of the spray carries on through, a little comes back out.
   */
  public spawnBlood(point: Vector3, direction: Vector3, nowMs: number): void {
    this.spawnBloodAt(point, direction, nowMs);
  }

  /** removes every bullet hole (map changes); transient effects are untouched */
  public clearDecals(): void {
    this.decals?.clear();
  }

  public getDecalCount(): number {
    return this.decals?.getActiveCount() ?? 0;
  }

  private count(base: number): number {
    return base <= 0 ? 0 : Math.max(1, Math.round(base * this.density));
  }

  private jitter(scale: number): number {
    return (this.random() * 2 - 1) * scale;
  }

  /** knocks a direction about, evenly in a box */
  private scatter(v: Vector3, spread: number): Vector3 {
    v.x += this.jitter(spread);
    v.y += this.jitter(spread);
    v.z += this.jitter(spread);
    return v;
  }

  /** returns how long the round takes to reach `to`, ms */
  private spawnTracer(request: ShotEffectRequest, profile: ShotEffectProfile): number {
    const remote = request.remote === true;
    let origin = request.from;
    if (!remote) {
      const drawn = this.options.getLocalTracerOrigin?.(request.weaponId);
      if (drawn && Number.isFinite(drawn.x + drawn.y + drawn.z) && drawn.distanceTo(request.to) > 0.05) {
        origin = drawn;
      }
    }
    const path = request.to.clone().sub(origin);
    const distance = path.length();
    if (distance < 1e-5) return 0;
    const direction = path.multiplyScalar(1 / distance);
    const remoteProfile = REMOTE_SHOT_EFFECTS[request.weaponId];
    // a local round flies away from the eye and shrinks to a dot on screen, so
    // its first frame is a long streak out of the barrel that then rushes on
    const length = remote
      ? Math.min(distance, remoteProfile.tracerLength)
      : Math.min(distance, Math.max(profile.tracerLength, Math.min(profile.tracerMaxLength, distance * 0.35)));
    // remote: the head reaches the endpoint in exactly travelMs. local: the
    // streak starts as [muzzle, length] and both ends move at tracerSpeed.
    const travelMs = remote
      ? remoteProfile.travelMs
      : Math.max(LOCAL_MIN_TRAVEL_MS, ((distance - length) / profile.tracerSpeed) * 1000);
    const speed = remote
      ? distance / Math.max(1e-3, travelMs / 1000)
      : profile.tracerSpeed;
    const intensity = profile.tracerIntensity * (remote ? 0.85 : 1);
    const ribbon = this.tracers.take();
    ribbon.setLook({
      core: profile.tracerColor,
      coreIntensity: intensity,
      glow: profile.tracerGlow,
      glowIntensity: intensity,
      width: profile.tracerWidth * (remote ? 1.6 : 1),
      minPixels: profile.tracerMinPixels * (remote ? 1.25 : 1),
      headBias: request.weaponId === 'awp' ? 1.1 : 1.5,
    });
    ribbon.userData.effectType = 'tracer';
    ribbon.userData.weaponId = request.weaponId;
    ribbon.userData.segmentLength = length;
    ribbon.userData.endpoint = request.to.toArray();
    ribbon.userData.travelMs = travelMs;
    const tail = new Vector3();
    const head = new Vector3();
    const place = (ageMs: number) => {
      const t = Math.max(0, ageMs) / 1000;
      let headAt: number;
      let tailAt: number;
      if (remote) {
        const travelled = speed * t;
        headAt = Math.min(distance, Math.max(length * 0.25, travelled));
        tailAt = Math.min(headAt, Math.max(0, travelled - length));
      } else {
        // short shots still sweep for LOCAL_MIN_TRAVEL_MS
        const sweep = Math.min(speed, Math.max(1, distance - length) / (travelMs / 1000));
        headAt = Math.min(distance, length + sweep * t);
        tailAt = Math.min(headAt, sweep * t);
      }
      head.copy(origin).addScaledVector(direction, headAt);
      tail.copy(origin).addScaledVector(direction, tailAt);
      ribbon.setSegment(tail, head);
      return { headAt, tailAt };
    };
    place(0);
    let wake: TracerRibbon | null = null;
    if (profile.wakeMs > 0) {
      // the whole path glows behind the round, so the shot reads from the gun to the hit
      wake = this.tracers.take();
      wake.setLook({
        core: profile.tracerColor,
        coreIntensity: intensity * 0.8,
        glow: profile.tracerGlow,
        glowIntensity: intensity * 0.8,
        width: profile.tracerWidth * (remote ? 1.6 : 1),
        minPixels: profile.tracerMinPixels,
        headBias: 0.5,
      });
      wake.userData.effectType = 'tracer-wake';
      wake.setSegment(origin, head);
      ribbon.add(wake);
    }
    const lifetimeMs = remote
      ? request.fatal ? remoteProfile.fatalTracerMs : remoteProfile.tracerMs
      : Math.max(profile.tracerMs, travelMs + (length / speed) * 1000 + 30, profile.wakeMs);
    ribbon.userData.clearMs = travelMs + (length / speed) * 1000;
    this.scene.add(ribbon);
    this.active.push({
      object: ribbon,
      parent: this.scene,
      bornMs: request.nowMs,
      lifetimeMs,
      baseOpacity: 1,
      holdRatio: 0.7,
      fadePower: 1,
      remote,
      preserveOnDeath: remote && request.fatal === true,
      setOpacity: (opacity, ageMs) => {
        const { headAt, tailAt } = place(ageMs);
        // once the tail reaches the endpoint the streak is gone
        const alive = headAt - tailAt > 1e-3 ? 1 : 0;
        ribbon.setIntensity(opacity * alive);
        if (wake) {
          const since = Math.max(0, ageMs - travelMs);
          const left = Math.max(0, 1 - since / profile.wakeMs);
          wake.setSegment(origin, head);
          // hot for a few frames, then the awp's heat haze hangs on faintly
          wake.setIntensity((Math.exp(-since / WAKE_COOL_MS) + profile.hazeStrength) * left);
        }
      },
      release: () => {
        if (wake) {
          wake.removeFromParent();
          this.tracers.give(wake);
        }
        this.tracers.give(ribbon);
      },
    });
    return travelMs;
  }

  private spawnMuzzle(request: ShotEffectRequest, direction: Vector3, profile: ShotEffectProfile): void {
    const flash = this.muzzles.take();
    const remote = request.remote === true;
    // Local muzzle feedback belongs to the first-person layer. A world-space
    // flash is otherwise overwritten by the later clearDepth + viewmodel pass.
    // Remote flashes continue to live at their physical world muzzle.
    const forwardOffset = remote ? 0.32 : 0.22;
    const overlayParent = remote ? null : this.localMuzzleParent;
    const parent = overlayParent ?? this.scene;
    const onMuzzle = !remote && this.moveToMuzzle(flash, parent, request.weaponId);
    if (!onMuzzle) {
      if (overlayParent) flash.position.set(...LOCAL_MUZZLE_ANCHORS[request.weaponId]);
      else flash.position.copy(request.from).addScaledVector(direction, forwardOffset);
    }
    // the tongue leaves down the bore: straight ahead in the viewmodel, along the shot in the world
    if (overlayParent) flash.quaternion.identity();
    else flash.quaternion.setFromUnitVectors(BORE_AXIS, direction);
    flash.visible = true;
    flash.userData.effectType = 'muzzle';
    flash.userData.weaponId = request.weaponId;
    flash.userData.origin = request.from.toArray();
    flash.userData.forwardOffset = forwardOffset;
    flash.layers.set(overlayParent ? 0 : EFFECTS_LAYER);
    parent.add(flash);
    if (!remote) this.options.onLocalMuzzleFlash?.(request.weaponId, request.nowMs);
    const lifetimeMs = remote ? REMOTE_SHOT_EFFECTS[request.weaponId].muzzleMs : profile.flashMs;
    flash.light({
      weapon: request.weaponId,
      color: profile.flashColor,
      intensity: profile.flashIntensity,
      scale: profile.flashScale * (remote ? 2.3 : overlayParent ? 1.05 : 1),
      lifetimeMs,
      seed: this.random(),
    }, overlayParent ? 20 : 3);
    this.active.push({
      object: flash,
      parent,
      bornMs: request.nowMs,
      lifetimeMs,
      baseOpacity: 1,
      // Preserve the sharp flash onset; the swell and fade cover the next frames.
      holdRatio: 0.3,
      fadePower: 1.8,
      remote,
      preserveOnDeath: remote && request.fatal === true,
      setOpacity: (opacity, ageMs) => {
        // the gun kicks while the flash burns, so the flash rides on the muzzle
        if (onMuzzle) this.moveToMuzzle(flash, parent, request.weaponId);
        flash.burn(opacity, ageMs);
      },
      release: () => this.muzzles.give(flash),
    });
  }

  /** puts a local flash on the drawn gun's muzzle, false when there is no gun to ask */
  private moveToMuzzle(flash: MuzzleFlash, parent: Object3D, weaponId: GunId): boolean {
    const socket = this.options.getLocalMuzzleWorldPosition?.(weaponId);
    if (!socket || !Number.isFinite(socket.x + socket.y + socket.z)) return false;
    parent.updateWorldMatrix(true, false);
    parent.worldToLocal(flash.position.copy(socket));
    return true;
  }

  private spawnMuzzleSmoke(request: ShotEffectRequest, direction: Vector3): void {
    let origin = request.from;
    if (!request.remote) {
      const drawn = this.options.getLocalTracerOrigin?.(request.weaponId);
      if (drawn && Number.isFinite(drawn.x + drawn.y + drawn.z)) origin = drawn;
    }
    const light = this.lightFactor(origin);
    const heavy = request.weaponId === 'awp';
    const count = this.count(heavy ? 9 : 5);
    const p = this.particle;
    const smoke = this.puffBursts.take().begin(origin, MUZZLE_SMOKE, this.puffTexture);
    for (let i = 0; i < count; i += 1) {
      const grey = (0.5 + this.random() * 0.15) * light;
      // most of it hangs at the crown and drifts up, some is still thrown ahead
      const thrown = this.random();
      p.offset.copy(direction).multiplyScalar(0.02 + this.random() * 0.1);
      p.velocity.copy(direction).multiplyScalar(0.2 + thrown * thrown * 2);
      p.velocity.x += this.jitter(0.3);
      p.velocity.y += 0.2 + this.random() * 0.45;
      p.velocity.z += this.jitter(0.3);
      p.color.setRGB(grey, grey, grey * 1.02);
      p.opacity = (heavy ? 0.16 : 0.12) + this.random() * 0.1;
      p.startSize = 0.05;
      p.endSize = (heavy ? 0.34 : 0.24) + this.random() * 0.25;
      p.lifetime = 0.55 + this.random() * 0.5;
      p.seed = this.random();
      smoke.push(p);
    }
    this.launch('muzzle-smoke', smoke, this.puffBursts, request.nowMs, request.remote === true);
  }

  /**
   * sparks, dust and chips thrown off a world hit, shaped by what was hit.
   * `reach` throws them wider on a far wall, or the hit is a few pixels there
   */
  private spawnSurfaceBurst(
    point: Vector3,
    normal: Vector3,
    incoming: Vector3,
    surface: SurfaceKind,
    bornMs: number,
    weaponId: GunId,
    reach: number,
  ): void {
    if (!Number.isFinite(point.x + point.y + point.z) || normal.lengthSq() < 1e-10) return;
    const look = SURFACE_LOOKS[surface] ?? SURFACE_LOOKS.generic;
    const n = normal.clone().normalize();
    const heavy = weaponId === 'awp' ? 1.35 : 1;
    // rounds glance off along the reflected direction
    const reflected = incoming.clone().normalize().reflect(n);
    const light = this.lightFactor(point.clone().addScaledVector(n, 0.05));
    const origin = point.clone().addScaledVector(n, 0.02);

    const p = this.particle;

    const sparkCount = this.count(look.sparks * heavy);
    if (sparkCount > 0) {
      const sparks = this.sparkBursts.take().begin(origin, SPARKS);
      p.offset.set(0, 0, 0);
      for (let i = 0; i < sparkCount; i += 1) {
        this.scatter(p.velocity.copy(reflected).multiplyScalar(0.6).addScaledVector(n, 0.7), 0.7)
          .normalize().multiplyScalar((4 + this.random() * 9) * reach);
        p.color.setRGB(1, 0.55 + this.random() * 0.25, 0.22).multiplyScalar(6 + this.random() * 10);
        p.opacity = 1;
        p.startSize = 0.016 + this.random() * 0.01;
        p.endSize = 0.006;
        p.lifetime = (0.12 + this.random() * 0.26) * look.sparkLife;
        p.seed = this.random();
        sparks.push(p);
      }
      this.launch('impact-sparks', sparks, this.sparkBursts, bornMs);
    }

    const dustCount = this.count(look.dust * heavy);
    if (dustCount > 0) {
      const dust = this.puffBursts.take().begin(origin, DUST, this.puffTexture);
      const [r, g, b] = look.dustColor;
      for (let i = 0; i < dustCount; i += 1) {
        // a few fast jets straight out of the crater, the rest rolls out around it
        const jet = i % 3 === 0;
        this.scatter(p.velocity.copy(n).multiplyScalar(jet ? 1.6 : 0.8), 0.6).normalize();
        p.offset.copy(p.velocity).multiplyScalar(0.05);
        p.velocity.multiplyScalar((jet ? 4 + this.random() * 4 : 1 + this.random() * 2.4) * reach);
        const tone = (0.85 + this.random() * 0.3) * light;
        p.color.setRGB(r * tone, g * tone, b * tone);
        p.opacity = 0.75 + this.random() * 0.25;
        p.startSize = (0.16 + this.random() * 0.12) * reach;
        p.endSize = (0.42 + this.random() * 0.4) * heavy * Math.sqrt(reach);
        p.lifetime = 0.5 + this.random() * 0.6;
        p.seed = this.random();
        dust.push(p);
      }
      this.launch('impact-dust', dust, this.puffBursts, bornMs);
    }

    const debrisCount = this.count(look.debris * heavy);
    if (debrisCount > 0) {
      const debris = this.puffBursts.take().begin(origin, DEBRIS);
      const [r, g, b] = look.debrisColor;
      p.offset.set(0, 0, 0);
      for (let i = 0; i < debrisCount; i += 1) {
        this.scatter(p.velocity.copy(n).addScaledVector(reflected, 0.3), 0.8)
          .normalize().multiplyScalar((2.2 + this.random() * 4.5) * reach);
        const tone = (0.7 + this.random() * 0.5) * light;
        p.color.setRGB(r * tone, g * tone, b * tone);
        p.opacity = 0.95;
        p.startSize = (0.016 + this.random() * 0.022) * reach;
        p.endSize = p.startSize;
        p.lifetime = 0.35 + this.random() * 0.45;
        p.seed = this.random();
        debris.push(p);
      }
      this.launch('impact-debris', debris, this.puffBursts, bornMs);
    }
  }

  private spawnBloodAt(point: Vector3, direction: Vector3, bornMs: number): void {
    if (direction.lengthSq() < 1e-10 || !Number.isFinite(point.x + point.y + point.z)) {
      return;
    }
    const through = direction.clone().normalize();
    const light = this.lightFactor(point);
    const p = this.particle;
    p.offset.set(0, 0, 0);
    const mist = this.puffBursts.take().begin(point, BLOOD_MIST, this.puffTexture);
    const mistCount = this.count(7);
    for (let i = 0; i < mistCount; i += 1) {
      // most of it carries on through, some sprays back out of the wound
      this.scatter(p.velocity.copy(through).multiplyScalar(i < 2 ? -0.6 : 1), 0.45)
        .normalize().multiplyScalar(0.6 + this.random() * 1.8);
      const red = (0.32 + this.random() * 0.12) * light;
      p.color.setRGB(red, red * 0.06, red * 0.05);
      p.opacity = 0.6 + this.random() * 0.25;
      p.startSize = 0.05;
      p.endSize = 0.22 + this.random() * 0.16;
      p.lifetime = 0.32 + this.random() * 0.28;
      p.seed = this.random();
      mist.push(p);
    }
    this.launch('blood', mist, this.puffBursts, bornMs);
    const drops = this.puffBursts.take().begin(point, DEBRIS);
    const dropCount = this.count(9);
    for (let i = 0; i < dropCount; i += 1) {
      this.scatter(p.velocity.copy(through), 0.55);
      p.velocity.y += 0.2;
      p.velocity.normalize().multiplyScalar(1.5 + this.random() * 3);
      const red = (0.25 + this.random() * 0.1) * light;
      p.color.setRGB(red, red * 0.04, red * 0.04);
      p.opacity = 0.95;
      p.startSize = 0.012 + this.random() * 0.01;
      p.endSize = 0.008;
      p.lifetime = 0.35 + this.random() * 0.3;
      p.seed = this.random();
      drops.push(p);
    }
    this.launch('blood', drops, this.puffBursts, bornMs);
  }

  private lightFactor(point: Vector3): number {
    const lit = this.options.lightAt?.(point);
    // shade still gets sky light, so never go fully dark
    return typeof lit === 'number' && Number.isFinite(lit) ? 0.42 + 0.58 * Math.min(1, Math.max(0, lit)) : 1;
  }

  /** puts a filled burst in the world; it goes back to its pool once it has burnt out */
  private launch(
    effectType: string,
    burst: ParticleBurst,
    pool: EffectPool<ParticleBurst>,
    bornMs: number,
    remote = false,
  ): void {
    burst.userData.effectType = effectType;
    this.scene.add(burst);
    this.active.push({
      object: burst,
      parent: this.scene,
      bornMs,
      lifetimeMs: burst.lifetime * 1000,
      baseOpacity: 1,
      holdRatio: 1,
      fadePower: 1,
      remote,
      setOpacity: (_opacity, ageMs) => burst.setAge(ageMs / 1000),
      release: () => pool.give(burst),
    });
  }

  /** a hot pop of light from the pool, turned at random */
  private takePop(color: number, intensity: number): Sprite {
    const pop = this.pops.take();
    pop.visible = true;
    pop.material.color.setHex(color).multiplyScalar(intensity);
    pop.material.opacity = 1;
    pop.material.rotation = this.random() * Math.PI * 2;
    return pop;
  }

  private spawnImpact(request: ShotEffectRequest, profile: ShotEffectProfile): void {
    if (request.remote) {
      // A remote player-hit endpoint can sit almost on the victim camera.
      // Use a compact, depth-tested arrival spark just in front of the surface.
      this.spawnRemoteImpactGlow(request, profile);
      return;
    }
    const normal = request.impactNormal?.clone().normalize() ?? new Vector3(0, 1, 0);
    const distance = request.from.distanceTo(request.to);
    // a hot pop where the round lands, a little bigger far away so it reads
    // next to the crosshair, capped so a long miss never becomes a billboard
    const scale = Math.min(0.42, Math.max(profile.impactScale, distance * 0.018));
    const flash = this.takePop(profile.impactColor, 5);
    flash.position.copy(request.to).addScaledVector(normal, 0.03);
    flash.scale.setScalar(scale);
    flash.userData.effectType = 'impact';
    flash.userData.weaponId = request.weaponId;
    flash.userData.radius = scale * 0.5;
    this.scene.add(flash);
    this.active.push({
      object: flash,
      parent: this.scene,
      bornMs: request.nowMs,
      lifetimeMs: profile.impactMs,
      baseOpacity: 1,
      holdRatio: 0.3,
      fadePower: 1.6,
      remote: false,
      setOpacity: (opacity, ageMs) => {
        flash.material.opacity = opacity;
        flash.scale.setScalar(scale * (0.8 + 0.5 * Math.min(1, ageMs / profile.impactMs)));
      },
      release: () => this.pops.give(flash),
    });
  }

  /**
   * A player hit endpoint can be only a few centimetres from the victim camera
   * and below its frustum. Place a compact arrival spark just behind it along
   * the incoming ray, shown when the round gets there.
   */
  private spawnRemoteImpactGlow(
    request: ShotEffectRequest,
    profile: ShotEffectProfile,
  ): void {
    const incoming = request.to.clone().sub(request.from);
    const distance = incoming.length();
    if (distance < 1e-5) return;
    incoming.multiplyScalar(1 / distance);

    const spark = this.takePop(profile.impactColor, 4);
    const backstep = Math.min(0.32, Math.max(0.12, distance * 0.025));
    spark.position.copy(request.to).addScaledVector(incoming, -backstep);
    const scale = request.weaponId === 'awp' ? 0.09 : 0.085;
    spark.scale.set(scale, scale, 1);
    spark.userData.effectType = 'impact-glow';
    spark.userData.weaponId = request.weaponId;
    spark.userData.endpoint = request.to.toArray();
    // The impact is an arrival cue, not a second muzzle flash. Hold it until the
    // round reaches the authoritative endpoint.
    spark.visible = false;
    this.scene.add(spark);
    this.active.push({
      object: spark,
      parent: this.scene,
      bornMs: request.nowMs + REMOTE_SHOT_EFFECTS[request.weaponId].travelMs,
      lifetimeMs: request.fatal
        ? REMOTE_SHOT_EFFECTS[request.weaponId].fatalImpactMs
        : REMOTE_SHOT_EFFECTS[request.weaponId].impactMs,
      baseOpacity: 0.95,
      holdRatio: request.fatal ? 0.35 : 0.25,
      fadePower: request.fatal ? 1.2 : 1.5,
      remote: true,
      preserveOnDeath: request.fatal === true,
      setOpacity: (opacity) => { spark.material.opacity = opacity; },
      release: () => this.pops.give(spark),
    });
  }

  public update(nowMs: number): void {
    this.decals?.update(nowMs);
    for (let i = this.active.length - 1; i >= 0; i -= 1) {
      const effect = this.active[i];
      if (nowMs < effect.bornMs) {
        effect.object.visible = false;
        continue;
      }
      effect.object.visible = true;
      const age = Math.max(0, nowMs - effect.bornMs);
      if (age >= effect.lifetimeMs) {
        this.removeAt(i);
        continue;
      }
      const remaining = 1 - age / effect.lifetimeMs;
      // Each cue gets a short full-opacity read followed by a smooth authored fade.
      const fade = age <= effect.lifetimeMs * effect.holdRatio
        ? 1
        : Math.max(0, remaining / Math.max(1e-6, 1 - effect.holdRatio)) ** effect.fadePower;
      effect.setOpacity(effect.baseOpacity * fade, age);
    }
  }

  /**
   * Clears stale/local feedback on death but preserves the just-arrived remote
   * round long enough to render. Respawn and disposal still call {@link clear}.
   */
  public clearForDeath(nowMs: number, preserveRecentRemoteMs = 120): void {
    for (let i = this.active.length - 1; i >= 0; i -= 1) {
      const effect = this.active[i];
      const ageMs = nowMs - effect.bornMs;
      const recentRemote = effect.remote && ageMs <= preserveRecentRemoteMs;
      const fatalCue = effect.preserveOnDeath === true && ageMs < effect.lifetimeMs;
      if (!recentRemote && !fatalCue) {
        this.removeAt(i);
      }
    }
  }

  public clear(): void {
    for (let i = this.active.length - 1; i >= 0; i -= 1) {
      this.removeAt(i);
    }
  }

  public getActiveCount(): number {
    return this.active.length;
  }

  private removeAt(index: number): void {
    const effect = this.active[index];
    effect.parent.remove(effect.object);
    effect.release();
    this.active.splice(index, 1);
  }

  public dispose(): void {
    this.clear();
    this.sparkBursts.dispose();
    this.puffBursts.dispose();
    this.muzzles.dispose();
    this.pops.dispose();
    this.tracers.dispose();
    this.decals?.dispose();
    this.flameTexture.dispose();
    this.popTexture.dispose();
    this.puffTexture.dispose();
  }
}
