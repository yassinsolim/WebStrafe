import {
  Bone,
  BoxGeometry,
  Euler,
  Group,
  MathUtils,
  Mesh,
  MeshStandardMaterial,
  Object3D,
  Quaternion,
  Vector3,
  type Camera,
  type Scene,
  type WebGLRenderer,
} from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { AttackKind, MultiplayerSnapshotPlayer, PlayerModel } from '../network/types';
import type { FireView } from '../network/MultiplayerTransport';
import { InterpolationBuffer } from '../netcode/InterpolationBuffer';
import { RemoteTimeline } from '../netcode/RemoteTimeline';
import {
  createCharacterSync,
  loadCharacterBody,
  type CharacterHandle,
} from '../characters/CharacterFactory';
import type { BodyId } from '../characters/catalog';
import type { CharacterLibrary } from '../characters/library';
import { armorToLook, decodeLook as decodeWire, defaultLook, encodeLook, lookForBot, type CharacterLook } from '../characters/look';
import { isCombatEnabled } from '../combat/combatConfig';
import { firearmStance, holdFirearm, isFirearm, type FirearmId } from './firearmPose';
import {
  applyBodyMotion,
  applyKnifeIdlePose,
  attachKnifeModel,
  loadKnifeMesh,
  type ArmRig,
} from './playerRig';
import { loadedRemoteFirearms, preloadRemoteFirearms, setRemoteFirearm } from './remoteFirearm';
import { remoteKnifeKey, setRemoteKatana, setRemoteKnife } from './remoteKnife';
import { CHEST_M } from '../characters/LocalAvatar';
import { ProbeLight } from '../world/probeLight';
import type { SH9ProbeField } from '../world/sh9Probes';
import { BodyMotionState, MAX_SHOWN_SPEED } from './thirdPersonMotion';

interface RemotePlayerActor {
  id: string;
  model: PlayerModel;
  /** the cosmetics string the current look came from ('' = default or bot look) */
  cosmetics: string;
  character: CharacterHandle | null;
  /** wears the procedural soldier until its body is loaded */
  standIn: boolean;
  group: Group;
  targetPosition: Vector3;
  displayPosition: Vector3;
  targetYaw: number;
  displayYaw: number;
  rig: ArmRig | null;
  /** stride, leans, aim and attacks (thirdPersonMotion.ts) */
  motion: BodyMotionState;
  /** where the player looks up or down, radians, as last sampled */
  displayPitch: number;
  idlePhase: number;
  buffer: InterpolationBuffer;
  /** timeline key: entity id plus its authority clock */
  clockKey: string | null;
  /** source-clock time of the pose shown last frame, for lag compensation */
  renderedSourceT: number | null;
  /** visual-only offset that eases out a mispredicted extrapolation */
  correction: Vector3;
  lastMode: 'interp' | 'extrap' | 'hold' | null;
  /** smoothed on-screen velocity, drives cloth sway */
  shownVelocity: Vector3;
  lastShown: Vector3;
  /** which weapon or knife pick the weapon hand holds (see remoteKnife.ts) */
  heldKey: string;
  /** the gun in both hands, null with a knife or the katana */
  firearm: { id: FirearmId; gun: Object3D } | null;
  /** the map's baked light where it stands */
  light: ProbeLight;
}

/** how fast a leftover extrapolation error fades, 1/s */
const CORRECTION_DECAY_RATE = 10;
/** errors bigger than this are resets, snap instead of gliding */
const MAX_CORRECTION_M = 3;

const MODEL_YAW_OFFSET = Math.PI;
/** only used for rows without timestamps (older servers/peers) */
export const REMOTE_POSITION_SMOOTHING_RATE = 14;

const gltfLoader = new GLTFLoader();
const tmpVelocity = new Vector3();
const tmpChest = new Vector3();

export class RemotePlayersRenderer {
  public readonly root = new Group();

  /** set to compile a body's shaders before it first shows in a running game */
  public warm: ((body: BodyId) => Promise<void> | undefined) | null = null;
  /** the map's baked light, null on maps without */
  public lightField: SH9ProbeField | null = null;

  private library: CharacterLibrary | null = null;
  /** bodies that can be worn without a stall */
  private readonly prepared = new Set<BodyId>();
  private readonly preparing = new Map<BodyId, Promise<void>>();
  private knifeTemplate: Object3D | null = null;
  private readonly actors = new Map<string, RemotePlayerActor>();
  private readonly timeline = new RemoteTimeline();
  private loaded = false;

  constructor() {
    this.root.name = 'RemotePlayersRoot';
  }

  public async load(): Promise<void> {
    // a failed knife build only costs the knife
    this.knifeTemplate = await this.loadKnifeTemplate().catch(() => null);
    this.loaded = true;
    // anyone who showed up before this gets dressed now
    for (const actor of [...this.actors.values()]) {
      if (!actor.character) this.redress(actor, actor.model, actor.cosmetics);
    }
  }

  /**
   * loads a body players can wear (and in combat the guns they hold) and
   * compiles it through `warm`. players who wear it stand in as the procedural
   * soldier until then, and keep that when it can't be loaded.
   */
  public prepareBody(body: BodyId): Promise<void> {
    let pending = this.preparing.get(body);
    if (!pending) {
      pending = this.loadBody(body);
      this.preparing.set(body, pending);
    }
    return pending;
  }

  private async loadBody(body: BodyId): Promise<void> {
    const [library] = await Promise.all([loadCharacterBody(body), isCombatEnabled() ? preloadRemoteFirearms() : undefined]);
    if (!library) return;
    this.library = library;
    await this.warm?.(body)?.catch(() => undefined);
    this.prepared.add(body);
    for (const actor of this.actors.values()) {
      if (actor.standIn && this.resolveLook(actor.id, actor.model, actor.cosmetics).skin === body) this.redress(actor, actor.model, actor.cosmetics);
    }
  }

  /**
   * compiles the armor shader against the real scene (lights, fog, environment)
   * behind a loading screen, so the first player who shows up doesn't cost a
   * visible stall. covers the bodies loaded so far; later ones go through `warm`.
   */
  public async warmUp(
    renderer: WebGLRenderer,
    scene: Scene,
    camera: Camera,
    retain?: (scene: Scene, camera: Camera) => Promise<void>,
    bodies: Iterable<BodyId> = this.prepared,
  ): Promise<void> {
    if (!this.loaded || !this.library) return;
    for (const skin of bodies) {
      const probe = createCharacterSync(this.library, { ...defaultLook('terrorist'), skin, tag: 'WARM' }, 'terrorist', { pose: 'none', lod: 0 });
      if (probe.rig) attachKnifeModel(probe.rig.rightWeaponHand, this.knifeTemplate);
      for (const gun of loadedRemoteFirearms()) probe.root.add(gun.clone());
      probe.root.position.set(0, -1000, 0);
      scene.add(probe.root);
      try {
        if (retain) await retain(scene, camera);
        else await renderer.compileAsync(scene, camera);
      } catch {
        // older drivers without parallel compile just compile on first draw
      } finally {
        probe.dispose();
      }
    }
  }

  /**
   * a dressed character per prepared body holding a knife, for the loading
   * screen's shader compile, so the first player who shows up doesn't cost a
   * visible stall. null until load() finished.
   */
  public createWarmUpProbes(): { objects: Object3D[]; dispose(): void } | null {
    const library = this.library;
    if (!this.loaded || !library) return null;
    const bodies = ['kit', ...this.prepared] as const;
    const probes = bodies.map((skin) => {
      const probe = createCharacterSync(library, { ...defaultLook('terrorist'), skin, tag: 'WARM' }, 'terrorist', { pose: 'none', lod: 0 });
      if (probe.rig) attachKnifeModel(probe.rig.rightWeaponHand, this.knifeTemplate);
      return probe;
    });
    return {
      objects: probes.map((probe) => probe.root),
      dispose: () => {
        for (const probe of probes) probe.dispose();
      },
    };
  }

  public update(dt: number, localNowMs = performance.now()): void {
    const smoothing = 1 - Math.exp(-dt * REMOTE_POSITION_SMOOTHING_RATE);
    const nowSec = localNowMs * 0.001;
    this.timeline.update(dt * 1000);

    for (const actor of this.actors.values()) {
      const renderT = actor.clockKey ? this.timeline.renderTime(actor.clockKey, localNowMs) : null;
      const sampled = renderT === null ? null : actor.buffer.sampleAt(renderT);
      if (sampled) {
        // coming back from extrapolation lands on the real path somewhere
        // else; keep showing where we were and bleed the gap out
        if (sampled.mode === 'interp' && actor.lastMode && actor.lastMode !== 'interp') {
          actor.correction.set(
            actor.displayPosition.x - sampled.position[0],
            actor.displayPosition.y - sampled.position[1],
            actor.displayPosition.z - sampled.position[2],
          );
          if (actor.correction.length() > MAX_CORRECTION_M) actor.correction.set(0, 0, 0);
        }
        actor.lastMode = sampled.mode;
        actor.correction.multiplyScalar(Math.exp(-dt * CORRECTION_DECAY_RATE));
        actor.displayPosition
          .set(sampled.position[0], sampled.position[1], sampled.position[2])
          .add(actor.correction);
        actor.displayYaw = sampled.yaw;
        actor.displayPitch = sampled.pitch;
        actor.renderedSourceT = sampled.sourceT;
      } else {
        actor.displayPosition.lerp(actor.targetPosition, smoothing);
        actor.displayYaw = lerpAngle(actor.displayYaw, actor.targetYaw, smoothing);
        actor.renderedSourceT = null;
      }
      actor.group.position.copy(actor.displayPosition);
      actor.group.rotation.set(0, actor.displayYaw + MODEL_YAW_OFFSET, 0);

      if (dt > 0) {
        tmpVelocity.subVectors(actor.displayPosition, actor.lastShown).divideScalar(dt);
        // a teleport or respawn is not motion
        if (tmpVelocity.length() > MAX_SHOWN_SPEED) tmpVelocity.set(0, 0, 0);
        actor.shownVelocity.lerp(tmpVelocity, 1 - Math.exp(-dt * 8));
      }
      actor.lastShown.copy(actor.displayPosition);
      actor.motion.step(dt, actor.shownVelocity, actor.displayYaw, actor.displayPitch);
      this.applyRigPose(actor, nowSec);
      if (actor.character) {
        (actor.character as { setVelocity?: (v: Vector3) => void }).setVelocity?.(actor.shownVelocity);
        actor.character.update(dt, nowSec);
        tmpChest.set(actor.displayPosition.x, actor.displayPosition.y + CHEST_M, actor.displayPosition.z);
        actor.character.setLight(this.lightField && actor.light.follow(this.lightField, tmpChest, dt));
      }
    }
  }

  public applySnapshot(
    players: MultiplayerSnapshotPlayer[],
    localId: string | null,
    receivedAtMs = performance.now(),
  ): void {
    const visibleIds = new Set<string>();

    for (const player of players) {
      if ((localId && player.id === localId) || player.alive === false) {
        continue;
      }
      visibleIds.add(player.id);

      // the armor part of the shared cosmetics field, keyed so an unchanged look is a no-op
      const shared = armorToLook(player.cosmetics?.armor, defaultLook(player.model));
      const cosmetics = shared ? encodeLook(shared) : '';
      let actor = this.actors.get(player.id);
      if (!actor) {
        actor = this.createActor(player.id, player.model, cosmetics, player.position, player.yaw);
        this.actors.set(player.id, actor);
        this.root.add(actor.group);
      }

      // a new team or look re-dresses the same actor, its motion history stays
      if (actor.model !== player.model || actor.cosmetics !== cosmetics) {
        this.redress(actor, player.model, cosmetics);
      }

      this.holdWeapon(actor, player);

      actor.targetPosition.set(player.position[0], player.position[1], player.position[2]);
      actor.targetYaw = player.yaw;
      if (typeof player.pitch === 'number' && Number.isFinite(player.pitch)) actor.displayPitch = player.pitch;
      if (typeof player.t === 'number' && Number.isFinite(player.t)) {
        const clockKey = `${player.clock ?? 'server'}|${player.id}`;
        if (actor.clockKey !== clockKey) {
          if (actor.clockKey) this.timeline.forget(actor.clockKey);
          actor.clockKey = clockKey;
          actor.buffer.clear();
        }
        const accepted = actor.buffer.push({
          t: player.t,
          position: [player.position[0], player.position[1], player.position[2]],
          velocity: [player.velocity[0], player.velocity[1], player.velocity[2]],
          yaw: player.yaw,
          pitch: player.pitch,
        });
        // only fresh samples feed the clock, a repeated row would read as jitter
        if (accepted) this.timeline.observe(clockKey, player.t, receivedAtMs);
      }
    }

    for (const [id, actor] of this.actors) {
      if (visibleIds.has(id)) {
        continue;
      }
      this.root.remove(actor.group);
      actor.character?.dispose();
      this.actors.delete(id);
      if (actor.clockKey) this.timeline.forget(actor.clockKey);
    }
  }

  /**
   * What the local player is looking at right now, per remote, in each
   * remote's authority clock. The authority rewinds every target to exactly
   * this time when resolving a shot.
   */
  public getFireView(): FireView {
    const targets: Record<string, number> = {};
    let observedAtMs: number | undefined;
    for (const actor of this.actors.values()) {
      if (actor.renderedSourceT === null) continue;
      targets[actor.id] = actor.renderedSourceT;
      if (actor.clockKey?.startsWith('server|')) {
        observedAtMs = Math.max(observedAtMs ?? -Infinity, actor.renderedSourceT);
      }
    }
    return { targets, observedAtMs };
  }

  /**
   * Where each remote is drawn this frame (feet and body yaw). The local knife
   * predicts hits against exactly this, the same poses getFireView() reports.
   */
  public getDisplayedPlayers(): Array<{ id: string; position: Vector3; yaw: number }> {
    const out: Array<{ id: string; position: Vector3; yaw: number }> = [];
    for (const actor of this.actors.values()) {
      out.push({ id: actor.id, position: actor.displayPosition.clone(), yaw: actor.displayYaw });
    }
    return out;
  }

  /** Presentation delay currently applied to a remote, in ms (for the debug hud). */
  public getPresentationDelayMs(playerId: string): number | null {
    const actor = this.actors.get(playerId);
    return actor?.clockKey ? this.timeline.delayMs(actor.clockKey) : null;
  }

  public triggerAttack(playerId: string, kind: AttackKind): void {
    this.actors.get(playerId)?.motion.triggerAttack(kind);
  }

  public getPlayerModel(playerId: string): PlayerModel | null {
    return this.actors.get(playerId)?.model ?? null;
  }

  /** true while a remote is drawn holding the katana */
  public isHoldingKatana(playerId: string): boolean {
    return this.actors.get(playerId)?.heldKey === 'katana';
  }

  /** the look a remote is shown in (null when unknown) */
  public getPlayerLook(playerId: string): CharacterLook | null {
    return this.actors.get(playerId)?.character?.look ?? null;
  }

  private createActor(
    id: string,
    model: PlayerModel,
    cosmetics: string,
    position: [number, number, number],
    yaw: number,
  ): RemotePlayerActor {
    const group = new Group();
    group.name = `RemotePlayer:${id}`;

    const displayPosition = new Vector3(position[0], position[1], position[2]);
    group.position.copy(displayPosition);
    group.rotation.set(0, yaw + MODEL_YAW_OFFSET, 0);

    const actor: RemotePlayerActor = {
      id,
      model,
      cosmetics,
      character: null,
      standIn: false,
      group,
      targetPosition: displayPosition.clone(),
      displayPosition,
      targetYaw: yaw,
      displayYaw: yaw,
      rig: null,
      motion: new BodyMotionState(hashToPhase(id)),
      displayPitch: 0,
      idlePhase: hashToPhase(id),
      buffer: new InterpolationBuffer(),
      clockKey: null,
      renderedSourceT: null,
      correction: new Vector3(),
      lastMode: null,
      shownVelocity: new Vector3(),
      lastShown: displayPosition.clone(),
      heldKey: remoteKnifeKey(undefined),
      firearm: null,
      light: new ProbeLight(),
    };

    this.redress(actor, model, cosmetics);
    return actor;
  }

  /** the look for a row: its own cosmetics, a stable bot look, or the team default */
  private resolveLook(id: string, model: PlayerModel, cosmetics: string): CharacterLook {
    const fallback = defaultLook(model);
    if (cosmetics) {
      const decoded = decodeWire(cosmetics, fallback);
      if (decoded) return decoded;
    }
    return id.startsWith('bot:') ? lookForBot(id, model) : fallback;
  }

  /** (re)builds what an actor wears; keeps its position, clock and buffer */
  private redress(actor: RemotePlayerActor, model: PlayerModel, cosmetics: string): void {
    actor.model = model;
    actor.cosmetics = cosmetics;
    if (!this.loaded) {
      if (actor.group.children.length === 0) actor.group.add(this.makeFallbackPlaceholder(model));
      return;
    }
    const look = this.resolveLook(actor.id, model, cosmetics);
    const ready = this.prepared.has(look.skin);
    if (!ready) void this.prepareBody(look.skin);
    if (actor.character && (!actor.standIn || !ready)) {
      actor.character.setLook(look, model);
    } else {
      actor.character?.dispose();
      actor.group.clear();
      const character = createCharacterSync(ready ? this.library : null, look, model, { pose: 'none' });
      actor.group.add(character.root);
      actor.character = character;
      actor.standIn = !ready;
      actor.rig = character.rig;
      if (actor.rig) attachKnifeModel(actor.rig.rightWeaponHand, this.knifeTemplate);
      // the next snapshot puts the player's own weapon back
      actor.heldKey = remoteKnifeKey(undefined);
      actor.firearm = null;
    }
    this.applyRigPose(actor, performance.now() * 0.001);
  }

  /** swaps what the weapon hand holds for the row's weapon; what's still loading is tried again with the next row */
  private holdWeapon(actor: RemotePlayerActor, player: MultiplayerSnapshotPlayer): void {
    if (!actor.rig) return;
    const hand = actor.rig.rightWeaponHand;
    const { weapon } = player;
    // the stand-in soldier's hands can't close around a gun, it keeps the knife
    if (isFirearm(weapon) && actor.rig.mpfbHands) {
      if (actor.heldKey === weapon) return;
      const gun = setRemoteFirearm(hand, weapon);
      if (!gun) return;
      actor.heldKey = weapon;
      actor.firearm = { id: weapon, gun };
      return;
    }
    const heldKey = weapon === 'katana' ? 'katana' : remoteKnifeKey(player.cosmetics?.knife);
    if (actor.heldKey === heldKey) return;
    if (weapon !== 'katana') setRemoteKnife(hand, player.cosmetics?.knife);
    else if (!setRemoteKatana(hand)) return;
    actor.heldKey = heldKey;
    actor.firearm = null;
  }

  private applyRigPose(actor: RemotePlayerActor, nowSec: number): void {
    const rig = actor.rig;
    if (!rig) {
      return;
    }

    this.resetRigToBase(rig);

    // A subtle breath so remotes are not perfectly frozen, phase-offset per id.
    const breath = Math.sin(nowSec * 1.1 + actor.idlePhase);
    if (actor.firearm) {
      const { id, gun } = actor.firearm;
      firearmStance(rig, id, breath);
      applyBodyMotion(rig, actor.motion.out);
      holdFirearm(rig, gun, id, actor.motion.out.aimPitch);
      return;
    }

    // Base stance: the exact same knife-hold the menu hero uses, so every player
    // in the world reads as gripping the knife the way the character preview
    // does (both arms in, blade out front) instead of the old splayed stance.
    applyKnifeIdlePose(rig);
    composeOptional(rig.spineUpper, breath * 0.01, 0, 0);
    composeOptional(rig.head, breath * 0.005, Math.sin(nowSec * 1.6 + actor.idlePhase) * 0.03, 0);

    // the stride, leans, aim pitch and the knife arm's attack on top
    applyBodyMotion(rig, actor.motion.out);
  }

  private resetRigToBase(rig: ArmRig): void {
    rig.rightUpper.quaternion.copy(rig.rightUpperBase);
    rig.rightLower.quaternion.copy(rig.rightLowerBase);
    rig.rightHand.quaternion.copy(rig.rightHandBase);

    if (rig.leftUpper && rig.leftUpperBase) {
      rig.leftUpper.quaternion.copy(rig.leftUpperBase);
    }
    if (rig.leftLower && rig.leftLowerBase) {
      rig.leftLower.quaternion.copy(rig.leftLowerBase);
    }
    if (rig.leftHand && rig.leftHandBase) {
      rig.leftHand.quaternion.copy(rig.leftHandBase);
    }
    if (rig.rightClavicle && rig.rightClavicleBase) {
      rig.rightClavicle.quaternion.copy(rig.rightClavicleBase);
    }
    if (rig.leftClavicle && rig.leftClavicleBase) {
      rig.leftClavicle.quaternion.copy(rig.leftClavicleBase);
    }
    if (rig.spineMid && rig.spineMidBase) {
      rig.spineMid.quaternion.copy(rig.spineMidBase);
    }
    if (rig.spineUpper && rig.spineUpperBase) {
      rig.spineUpper.quaternion.copy(rig.spineUpperBase);
    }
    if (rig.neck && rig.neckBase) {
      rig.neck.quaternion.copy(rig.neckBase);
    }
    if (rig.head && rig.headBase) {
      rig.head.quaternion.copy(rig.headBase);
    }
  }

  private async loadKnifeTemplate(): Promise<Object3D | null> {
    return loadKnifeMesh(gltfLoader);
  }

  private makeFallbackPlaceholder(model: PlayerModel): Object3D {
    const color = model === 'terrorist' ? 0x9d5c3a : 0x4a6e8a;
    const mesh = new Mesh(new BoxGeometry(0.45, 1.78, 0.28), new MeshStandardMaterial({ color }));
    const placeholder = new Group();
    mesh.position.y = 0.89;
    placeholder.add(mesh);
    return placeholder;
  }
}

function hashToPhase(value: string): number {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) / 4294967295 * Math.PI * 2;
}

const composeEuler = new Euler(0, 0, 0, 'XYZ');
const composeQuat = new Quaternion();

/** Multiplies a local-space Euler rotation onto a bone's current quaternion. */
function composeLocal(bone: Bone, x: number, y: number, z: number): void {
  composeEuler.set(x, y, z, 'XYZ');
  composeQuat.setFromEuler(composeEuler);
  bone.quaternion.multiply(composeQuat).normalize();
}

function composeOptional(bone: Bone | null, x: number, y: number, z: number): void {
  if (bone) {
    composeLocal(bone, x, y, z);
  }
}

function lerpAngle(current: number, target: number, alpha: number): number {
  const delta = MathUtils.euclideanModulo(target - current + Math.PI, Math.PI * 2) - Math.PI;
  return current + delta * alpha;
}
