import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Object3D, Quaternion, Vector3 } from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { beforeAll, describe, expect, it } from 'vitest';
import { ArmorCharacter } from '../../characters/ArmorCharacter';
import { CharacterLibrary } from '../../characters/library';
import { defaultLook } from '../../characters/look';
import { firearmStance, holdFirearm, isFirearm, type FirearmId } from '../firearmPose';
import { applyBodyMotion, type ArmRig } from '../playerRig';
import { BodyMotionState } from '../thirdPersonMotion';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
/** where each hand holds the guns, gun frame */
const FORE_END: Record<FirearmId, Vector3> = { awp: new Vector3(0, 0.055, -0.3), deagle: new Vector3(0, -0.03, -0.01) };

let library: CharacterLibrary;
beforeAll(async () => {
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  await MeshoptDecoder.ready;
  const data = readFileSync(path.join(ROOT, 'public/characters/armor.glb')).buffer;
  library = CharacterLibrary.fromGltf(await new Promise<GLTF>((resolve, reject) => loader.parse(data, '', resolve, reject)));
}, 60_000);

function hold(weapon: FirearmId, pitch: number, speed: number): { rig: ArmRig; gun: Object3D } {
  const character = new ArmorCharacter(library, { ...defaultLook('terrorist'), skin: 'kit' }, 'terrorist', { pose: 'none' });
  const rig = character.rig!;
  const gun = new Object3D();
  rig.rightWeaponHand.add(gun);
  const motion = new BodyMotionState(0);
  // facing down -z in the game is +z for the model
  for (let i = 0; i < 90; i += 1) motion.step(1 / 60, new Vector3(0, 0, -speed), 0, pitch, true);
  firearmStance(rig, weapon);
  applyBodyMotion(rig, motion.out);
  expect(holdFirearm(rig, gun, weapon, motion.out.aimPitch)).toBe(true);
  character.root.updateMatrixWorld(true);
  return { rig, gun };
}

describe('third-person firearm pose', () => {
  it('knows the guns from the melee weapons', () => {
    expect(['awp', 'deagle', 'knife', 'katana', undefined].map(isFirearm)).toEqual([true, true, false, false, false]);
  });

  it.each([
    ['awp', 0, 0], ['awp', 0.6, 0], ['awp', -0.6, 3], ['deagle', 0, 3], ['deagle', 0.6, 0], ['deagle', -0.6, 0],
  ] as const)('%s at pitch %d and %d m/s: barrel on the aim line, both hands on the gun', (weapon, pitch, speed) => {
    const { rig, gun } = hold(weapon, pitch, speed);
    const barrel = new Vector3(0, 0, -1).applyQuaternion(gun.getWorldQuaternion(new Quaternion()));
    expect(barrel.angleTo(new Vector3(0, Math.sin(pitch), Math.cos(pitch)))).toBeLessThan(0.02);
    // real size whatever the body's bones are scaled to
    expect(gun.getWorldScale(new Vector3()).x).toBeCloseTo(1, 3);
    // wrist to palm is under 12 cm
    const rightHand = gun.worldToLocal(rig.rightHand.getWorldPosition(new Vector3()));
    expect(rightHand.length()).toBeLessThan(0.12);
    const leftHand = gun.worldToLocal(rig.leftHand!.getWorldPosition(new Vector3()));
    expect(leftHand.distanceTo(FORE_END[weapon])).toBeLessThan(0.12);
    // elbows bent, not locked straight
    for (const [upper, lower, hand] of [[rig.rightUpper, rig.rightLower, rig.rightHand], [rig.leftUpper!, rig.leftLower!, rig.leftHand!]]) {
      const [a, b, c] = [upper, lower, hand].map((bone) => bone.getWorldPosition(new Vector3()));
      expect(b.clone().sub(a).angleTo(c.clone().sub(b))).toBeGreaterThan(0.15);
    }
  });
});
