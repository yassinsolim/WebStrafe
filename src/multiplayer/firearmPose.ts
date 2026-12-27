import { type Bone, type Object3D, Quaternion, Vector3 } from 'three';
import type { WeaponId } from '../combat/weapons';
import { frameFromAxes, solveTwoBone } from '../viewmodel/ik';
import {
  curlHand,
  fistChannel,
  modelRotation,
  rotateWorld,
  turnBone,
  type ArmRig,
  type FistChannel,
} from './playerRig';

/**
 * how a third-person body holds a gun: both hands on it, the barrel on the aim
 * line. the stance (firearmStance) turns the chest, neck and shoulders first,
 * applyBodyMotion walks and pitches that, then holdFirearm puts the gun where
 * the shoulder and the eye want it and brings both hands to it with ik, so the
 * grip holds whatever the legs, the leans and the aim do.
 */
export type FirearmId = Extract<WeaponId, 'awp' | 'deagle'>;

export function isFirearm(weapon: string | undefined): weapon is FirearmId {
  return weapon === 'awp' || weapon === 'deagle';
}

const DEG = Math.PI / 180;
const table = (rows: number[][]): number[][] => rows.map((row) => row.map((d) => d * DEG));

/** where a hand's channel goes on the gun: gun frame (barrel -z, up +y), directions need not be square */
interface HandHold {
  at: Vector3;
  /** little finger to index */
  axis: Vector3;
  /** wrist to knuckles */
  front: Vector3;
  fingers: number[][];
  thumb: number[];
  /** where the elbow points from the shoulder, model frame (faces +z, left +x) */
  elbow: Vector3;
}

interface FirearmHold {
  /** chest turned right of the aim (left shoulder first), chest lean and head pitch and roll, radians */
  blade: number;
  lean: number;
  headPitch: number;
  headRoll: number;
  /** right and left shoulder brought forward */
  shoulders: [number, number];
  right: HandHold;
  left: HandHold;
}

const HOLDS: Record<FirearmId, FirearmHold> = {
  // stock in the shoulder, cheek on it, the left hand under the fore-end
  awp: {
    blade: 0.55,
    lean: 0.1,
    headPitch: 0.16,
    headRoll: 0.2,
    shoulders: [0.12, 0.12],
    right: {
      at: new Vector3(0, -0.018, 0.012),
      axis: new Vector3(0, 0.97, -0.24),
      front: new Vector3(0, 0, -1),
      fingers: table([[34, 34, 18], [66, 88, 56], [70, 88, 56], [74, 86, 52]]),
      thumb: [16, 30, 24].map((d) => d * DEG),
      elbow: new Vector3(-0.5, -0.8, -0.1),
    },
    left: {
      at: new Vector3(0, 0.055, -0.3),
      axis: new Vector3(-0.45, 0, -0.9),
      front: new Vector3(0.9, 0, -0.45),
      fingers: table([[38, 48, 30], [42, 52, 32], [46, 52, 32], [50, 52, 30]]),
      thumb: [2, 10, 8].map((d) => d * DEG),
      elbow: new Vector3(0.2, -1, 0),
    },
  },
  // both arms out in front of the face, the left hand wrapped over the right
  deagle: {
    blade: 0.14,
    lean: 0.12,
    headPitch: 0.06,
    headRoll: 0.04,
    shoulders: [0.14, 0.14],
    right: {
      at: new Vector3(0, -0.018, 0.006),
      axis: new Vector3(0, 1, -0.1),
      front: new Vector3(0, 0, -1),
      fingers: table([[34, 34, 18], [66, 88, 56], [70, 88, 56], [74, 86, 52]]),
      thumb: [6, 12, 8].map((d) => d * DEG),
      elbow: new Vector3(-0.6, -1, 0),
    },
    left: {
      at: new Vector3(-0.006, -0.03, -0.012),
      axis: new Vector3(0, 1, -0.2),
      front: new Vector3(0.6, 0, -0.8),
      fingers: table([[56, 66, 40], [58, 68, 42], [60, 68, 42], [62, 66, 40]]),
      thumb: [2, 8, 6].map((d) => d * DEG),
      elbow: new Vector3(0.6, -1, 0),
    },
  },
};

// the right eye in the head bone's frame (+x up, +y ahead, +z to the left)
const EYE = new Vector3(0.06, 0.09, -0.032);
// the scope's axis above the awp's origin, its butt behind it and the butt's middle
const SCOPE_Y = 0.134;
const BUTT_Z = 0.286;
const BUTT_Y = 0.02;
// how far the butt may leave the shoulder pocket up or down to bring the scope to the eye
const BUTT_SLACK = 0.07;
// the pocket from the shoulder joint: in toward the neck and ahead of it
const POCKET_IN = 0.045;
const POCKET_AHEAD = 0.075;
// the deagle's sight line above its origin, and how far ahead of the shoulders it is held
const SIGHT_Y = 0.083;
const PISTOL_REACH = 0.46;
// how much of a hand's roll the forearm takes, so the wrist doesn't wring
const FOREARM_ROLL = 0.55;

const X = new Vector3(1, 0, 0);
const Y = new Vector3(0, 1, 0);
const Z = new Vector3(0, 0, 1);

const modelQ = new Quaternion();
const gunQ = new Quaternion();
const gunOrigin = new Vector3();
const aim = new Vector3();
const up = new Vector3();
const right = new Vector3();
const eye = new Vector3();
const pocket = new Vector3();
const shoulder = new Vector3();
const elbow = new Vector3();
const wrist = new Vector3();
const target = new Vector3();
const pole = new Vector3();
const bend = new Vector3();
const from = new Vector3();
const to = new Vector3();
const holdX = new Vector3();
const holdY = new Vector3();
const holdZ = new Vector3();
const handQ = new Quaternion();
const frameQ = new Quaternion();
const turnQ = new Quaternion();
const parentQ = new Quaternion();
const channel: FistChannel = { centre: new Vector3(), axis: new Vector3(), front: new Vector3(), index: 0, pinky: 0 };

/** the chest, neck and shoulders behind the gun, on the bind pose. `breath` is -1..1 */
export function firearmStance(rig: ArmRig, weapon: FirearmId, breath = 0): void {
  const hold = HOLDS[weapon];
  if (rig.spineMid) {
    turnBone(rig.spineMid, X, hold.lean * 0.4);
    turnBone(rig.spineMid, Y, -hold.blade * 0.4);
  }
  if (rig.spineUpper) {
    turnBone(rig.spineUpper, X, hold.lean * 0.6 + breath * 0.008);
    turnBone(rig.spineUpper, Y, -hold.blade * 0.6);
  }
  // the head turns back to the aim, comes forward and leans onto the stock
  if (rig.neck) {
    turnBone(rig.neck, Y, hold.blade * 0.4);
    turnBone(rig.neck, X, hold.headPitch * 1.4);
    turnBone(rig.neck, Z, hold.headRoll * 0.5);
  }
  if (rig.head) {
    turnBone(rig.head, Y, hold.blade * 0.6);
    turnBone(rig.head, X, -hold.headPitch * 0.4 - hold.lean);
    turnBone(rig.head, Z, hold.headRoll * 0.5);
  }
  if (rig.rightClavicle) turnBone(rig.rightClavicle, Y, hold.shoulders[0]);
  if (rig.leftClavicle) turnBone(rig.leftClavicle, Y, -hold.shoulders[1]);
}

/**
 * puts `gun` (a child of the right weapon hand) on the aim line and both hands
 * on it. the body must be posed already; `pitch` is where the player looks,
 * radians, + up. false when the rig has no mpfb hands or left arm
 */
export function holdFirearm(rig: ArmRig, gun: Object3D, weapon: FirearmId, pitch: number): boolean {
  if (!rig.mpfbHands || !rig.head || !rig.leftUpper || !rig.leftLower || !rig.leftHand || !rig.leftUpperBase || !rig.leftLowerBase || !rig.leftHandBase) return false;
  const hold = HOLDS[weapon];
  modelRotation(rig.head, modelQ);
  aim.set(0, Math.sin(pitch), Math.cos(pitch)).applyQuaternion(modelQ);
  up.set(0, Math.cos(pitch), -Math.sin(pitch)).applyQuaternion(modelQ);
  right.crossVectors(aim, up);
  gunQ.copy(frameFromAxes(right, up, holdZ.copy(aim).negate(), frameQ));

  rig.head.updateWorldMatrix(true, false);
  rig.rightUpper.updateWorldMatrix(true, false);
  rig.leftUpper.updateWorldMatrix(true, false);
  eye.copy(EYE).applyMatrix4(rig.head.matrixWorld);
  shoulder.setFromMatrixPosition(rig.rightUpper.matrixWorld);
  if (weapon === 'awp') {
    pocket.copy(shoulder).addScaledVector(right, -POCKET_IN).addScaledVector(aim, POCKET_AHEAD);
    // the scope at the eye's height as far as the butt stays in the shoulder
    const butt = pocket.dot(up);
    const height = Math.max(butt - BUTT_SLACK, Math.min(butt + BUTT_SLACK, eye.dot(up) - SCOPE_Y + BUTT_Y)) - BUTT_Y;
    placeGun((eye.dot(right) + pocket.dot(right)) / 2, height, pocket.dot(aim) + BUTT_Z);
  } else {
    pocket.setFromMatrixPosition(rig.leftUpper.matrixWorld).add(shoulder).multiplyScalar(0.5);
    placeGun((eye.dot(right) + pocket.dot(right)) / 2, eye.dot(up) - SIGHT_Y - 0.01, pocket.dot(aim) + PISTOL_REACH);
  }

  reach(rig.rightUpper, rig.rightLower, rig.rightHand, rig.rightUpperBase, rig.rightLowerBase, rig.rightHandBase, rig.rightFingers, rig.rightFingerBases, hold.right);
  curlHand(rig.rightFingers, rig.rightFingerBases, rig.rightThumb, rig.rightThumbBases, hold.right.fingers, hold.right.thumb);
  // the gun rides the right hand, so a grip out of reach takes it along
  rig.rightHand.updateWorldMatrix(true, false);
  target.copy(channel.centre).applyMatrix4(rig.rightHand.matrixWorld);
  gunOrigin.copy(target).sub(from.copy(hold.right.at).applyQuaternion(gunQ));
  const parent = gun.parent!;
  parent.updateWorldMatrix(true, false);
  gun.position.copy(gunOrigin);
  parent.worldToLocal(gun.position);
  gun.quaternion.copy(parent.getWorldQuaternion(parentQ).invert().multiply(gunQ));
  // some bodies scale their bones, the gun keeps its real size
  gun.scale.setScalar(1 / from.setFromMatrixColumn(parent.matrixWorld, 0).length());

  reach(rig.leftUpper, rig.leftLower, rig.leftHand, rig.leftUpperBase, rig.leftLowerBase, rig.leftHandBase, rig.leftFingers, rig.leftFingerBases, hold.left);
  curlHand(rig.leftFingers, rig.leftFingerBases, rig.leftThumb, rig.leftThumbBases, hold.left.fingers, hold.left.thumb);
  return true;
}

/** the gun's origin from its distances along the aim frame */
function placeGun(side: number, height: number, ahead: number): void {
  gunOrigin.set(0, 0, 0).addScaledVector(right, side).addScaledVector(up, height).addScaledVector(aim, ahead);
}

/** brings one hand to its hold on the gun; leaves the hand's channel in `channel` */
function reach(
  upper: Bone,
  lower: Bone,
  hand: Bone,
  upperBase: Quaternion,
  lowerBase: Quaternion,
  handBase: Quaternion,
  fingers: Bone[],
  fingerBases: Quaternion[],
  hold: HandHold,
): void {
  upper.quaternion.copy(upperBase);
  lower.quaternion.copy(lowerBase);
  hand.quaternion.copy(handBase);
  upper.updateWorldMatrix(true, true);
  if (!fistChannel(hand, fingers, fingerBases, hold.fingers, channel)) return;

  // the hand's world rotation: its channel and knuckles onto the hold's
  frameQ.copy(square(channel.axis, channel.front, frameQ)).invert();
  holdX.copy(hold.axis).applyQuaternion(gunQ);
  handQ.copy(square(holdX, from.copy(hold.front).applyQuaternion(gunQ), turnQ)).multiply(frameQ);
  const scale = from.setFromMatrixColumn(hand.matrixWorld, 0).length();
  target.copy(hold.at).applyQuaternion(gunQ).add(gunOrigin);
  target.sub(to.copy(channel.centre).multiplyScalar(scale).applyQuaternion(handQ));

  shoulder.setFromMatrixPosition(upper.matrixWorld);
  elbow.setFromMatrixPosition(lower.matrixWorld);
  wrist.setFromMatrixPosition(hand.matrixWorld);
  pole.copy(hold.elbow).applyQuaternion(modelQ).add(shoulder);
  solveTwoBone(shoulder, target, pole, shoulder.distanceTo(elbow), elbow.distanceTo(wrist), bend, target);
  swing(upper, elbow, bend);
  lower.updateWorldMatrix(true, true);
  wrist.setFromMatrixPosition(hand.matrixWorld);
  swing(lower, wrist, target);

  // the forearm takes part of the hand's roll
  hand.updateWorldMatrix(true, false);
  turnQ.copy(handQ).multiply(hand.getWorldQuaternion(frameQ).invert());
  const along = from.subVectors(target, bend).normalize();
  let roll = 2 * Math.atan2(along.x * turnQ.x + along.y * turnQ.y + along.z * turnQ.z, turnQ.w);
  if (roll > Math.PI) roll -= 2 * Math.PI;
  else if (roll < -Math.PI) roll += 2 * Math.PI;
  rotateWorld(lower, turnQ.setFromAxisAngle(along, roll * FOREARM_ROLL));
  lower.updateWorldMatrix(false, false);
  hand.quaternion.copy(lower.getWorldQuaternion(frameQ).invert().multiply(handQ)).normalize();
}

/** turns a bone so its child at `child` comes to lie toward `goal` (world points) */
function swing(bone: Bone, child: Vector3, goal: Vector3): void {
  const root = holdY.setFromMatrixPosition(bone.matrixWorld);
  from.subVectors(child, root).normalize();
  to.subVectors(goal, root).normalize();
  rotateWorld(bone, turnQ.setFromUnitVectors(from, to));
}

/** the rotation whose x is `axis` and whose y is as close to `front` as square allows */
function square(axis: Vector3, front: Vector3, out: Quaternion): Quaternion {
  holdX.copy(axis).normalize();
  holdY.copy(front).addScaledVector(holdX, -front.dot(holdX)).normalize();
  holdZ.crossVectors(holdX, holdY);
  return frameFromAxes(holdX, holdY, holdZ, out);
}
