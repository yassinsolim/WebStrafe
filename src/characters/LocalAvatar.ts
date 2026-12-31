import { Group, type Object3D, Vector3 } from 'three';
import type { AttackKind, PlayerModel } from '../network/types';
import { applyBodyMotion, attachKnifeModel, loadKnifeMesh } from '../multiplayer/playerRig';
import { BodyMotionState, MAX_SHOWN_SPEED } from '../multiplayer/thirdPersonMotion';
import { createCharacter, type CharacterHandle } from './CharacterFactory';
import type { CharacterLook } from './look';
import { ProbeLight } from '../world/probeLight';
import type { SH9ProbeField } from '../world/sh9Probes';

/** the model faces +z, the game's yaw 0 looks down -z */
const MODEL_YAW_OFFSET = Math.PI;
/** the light of the whole body is taken at the chest */
export const CHEST_M = 1.1;

/**
 * your own character, drawn only when the camera leaves your head (the
 * third-person debug camera). it follows the movement controller's feet and
 * yaw, so what you see is what everyone else sees of you.
 */
export class LocalAvatar {
  public readonly root = new Group();
  /** the map's baked light, null on maps without */
  lightField: SH9ProbeField | null = null;
  private character: CharacterHandle | null = null;
  private look: CharacterLook;
  private team: PlayerModel;
  private building = false;
  private knife: Object3D | null = null;
  private readonly lastFeet = new Vector3();
  private readonly velocity = new Vector3();
  private readonly motion = new BodyMotionState();
  private readonly light = new ProbeLight();
  private readonly chest = new Vector3();

  constructor(look: CharacterLook, team: PlayerModel) {
    this.look = look;
    this.team = team;
    this.root.name = 'LocalAvatar';
    this.root.visible = false;
  }

  setLook(look: CharacterLook, team: PlayerModel): void {
    this.look = look;
    this.team = team;
    this.character?.setLook(look, team);
  }

  triggerAttack(kind: AttackKind): void {
    this.motion.triggerAttack(kind);
  }

  update(dt: number, nowSec: number, feet: Vector3, yaw: number, visible: boolean, pitch = 0, grounded?: boolean): void {
    this.root.visible = visible;
    if (!visible) {
      this.lastFeet.copy(feet);
      return;
    }
    if (!this.character) {
      void this.build();
      return;
    }
    if (dt > 0) {
      const step = feet.clone().sub(this.lastFeet).divideScalar(dt);
      if (step.length() < MAX_SHOWN_SPEED) this.velocity.lerp(step, 1 - Math.exp(-dt * 8));
    }
    this.lastFeet.copy(feet);
    this.root.position.copy(feet);
    this.root.rotation.set(0, yaw + MODEL_YAW_OFFSET, 0);
    (this.character as { setVelocity?: (v: Vector3) => void }).setVelocity?.(this.velocity);
    this.character.update(dt, nowSec);
    this.chest.set(feet.x, feet.y + CHEST_M, feet.z);
    this.character.setLight(this.lightField && this.light.follow(this.lightField, this.chest, dt));
    // the stance is posed in update; the stride, aim and swings go on top
    this.motion.step(dt, this.velocity, yaw, pitch, grounded);
    if (this.character.rig) applyBodyMotion(this.character.rig, this.motion.out);
  }

  dispose(): void {
    this.character?.dispose();
    this.character = null;
    this.root.removeFromParent();
  }

  private async build(): Promise<void> {
    if (this.building) return;
    this.building = true;
    const [character, knife] = await Promise.all([
      createCharacter(this.look, this.team, { pose: 'stance' }),
      this.knife ? Promise.resolve(this.knife) : loadKnifeMesh().catch(() => null),
    ]);
    this.knife = knife;
    character.setLook(this.look, this.team);
    if (character.rig) attachKnifeModel(character.rig.rightWeaponHand, knife);
    this.character = character;
    this.root.add(character.root);
  }
}
