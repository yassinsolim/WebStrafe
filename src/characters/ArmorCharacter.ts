import {
  Bone,
  Box3,
  Group,
  LOD,
  MathUtils,
  Matrix4,
  Quaternion,
  Skeleton,
  SkinnedMesh,
  Sphere,
  Vector3,
} from 'three';
import type { PlayerModel } from '../network/types';
import { BounceUniforms } from '../render/bounceLight';
import type { SH9Sample } from '../world/sh9Probes';
import { applyKnifeIdlePose, applyMenuIdlePose, buildArmRig, type ArmRig } from '../multiplayer/playerRig';
import { ArmorMaterial } from './armorMaterial';
import { ARMOR_SLOTS, type BodyId, type CharacterToneMap } from './catalog';
import { attachDecals } from './decals';
import { LOD_LEVELS, mergeParts, type CharacterLibrary, type PartMesh } from './library';
import type { CharacterLook } from './look';
import { ALL_JOINTS, bindPose, buildSkeleton, CAP_HELPERS } from './skeleton';
import { SkinMaterial } from './skinMaterial';
import type { SkinAsset } from './skins';

export type CharacterDetail = 'high' | 'medium' | 'low';

/**
 * camera distances where lod 1 and lod 2 take over, per detail setting (the
 * graphics preset). low and balanced drop to the lighter lods early so six
 * players cost about what main's soldiers did on weak and software gl
 * (docs/PERFORMANCE.md, characters section).
 */
export const LOD_DISTANCES: Record<CharacterDetail, [number, number]> = {
  high: [9, 24],
  medium: [2.5, 7],
  low: [1.5, 3],
};
let detail: CharacterDetail = 'high';
const live = new Set<ArmorCharacter>();

/** global character detail; lower settings switch to the lighter lods sooner */
export function setCharacterDetail(next: CharacterDetail): void {
  detail = next;
  for (const character of live) character.refreshLodDistances();
}

/** a body (or its fine detail) arrived, or turned out to be missing: whoever waited for it puts it on */
export function redressCharacters(body: BodyId): void {
  for (const character of live) character.bodyChanged(body);
}

export function getCharacterDetail(): CharacterDetail {
  return detail;
}

export interface ArmorCharacterOptions {
  /** 'stance' holds the combat knife idle, 'menu' the relaxed menu idle, 'none' leaves the bones to the caller */
  pose?: 'stance' | 'menu' | 'none';
  /** pin one level of detail (screenshots, the menu); default switches by distance */
  lod?: 0 | 1 | 2 | 'auto';
  /** the menu stages tone map with aces, the world with the map's grade (default) */
  toneMap?: CharacterToneMap;
}

const BOUNDS = new Sphere(new Vector3(0, 0.95, 0), 1.25);
const BOUNDS_BOX = new Box3(new Vector3(-0.8, -0.05, -0.8), new Vector3(0.8, 2.0, 0.8));
// proportions on top of the bind pose: longer legs under a slightly smaller
// upper body and helmet, so the armor reads less stubby and toy-like
const LEG_SCALE = 1.06;
const UPPER_SCALE = 0.96;
const HEAD_SCALE = 0.93;
const CAPE = ['cape_0', 'cape_1', 'cape_2', 'cape_3'];
const TAIL = ['tail_0', 'tail_1', 'tail_2'];
const tmpQ = new Quaternion();
const tmpV = new Vector3();
const ONE = new Vector3(1, 1, 1);
const AXIS_Y = new Vector3(0, 1, 0);
const AXIS_Z = new Vector3(0, 0, 1);

interface ClothBone {
  bone: Bone;
  base: Quaternion;
  swing: number;
  swingVel: number;
  side: number;
  sideVel: number;
}

/**
 * a dressed character: the shared skeleton, one skinned mesh per lod (one draw
 * call), the look's material, and cloth bones that swing with movement. it
 * wears either a whole-body skin (skins.ts: the skeleton takes the skin's
 * joint positions) or the kit, merged from the chosen armor pieces with
 * decals. the knife stance comes from the same playerRig pose code either way.
 */
const capRel = new Quaternion();
const capQ = new Quaternion();
const capPivot = new Vector3();
const capUp = new Vector3();
const capDown = new Vector3();

export class ArmorCharacter {
  public readonly root = new Group();
  public readonly rig: ArmRig | null;
  public look: CharacterLook;
  public team: PlayerModel;

  private readonly bones: Map<string, Bone>;
  readonly skeleton: Skeleton;
  private readonly bindWorld = new Map<string, Matrix4>();
  private readonly lod = new LOD();
  private readonly meshes: SkinnedMesh[] = [];
  private readonly bounce = new BounceUniforms();
  private readonly material = new ArmorMaterial(false, this.bounce);
  private readonly farMaterial = new ArmorMaterial(true, this.bounce);
  private readonly skinMaterial = new SkinMaterial(this.bounce);
  /** the skin worn, null for the kit */
  private skin: SkinAsset | null = null;
  private bodyKey = '';
  private readonly cloth: ClothBone[] = [];
  private readonly caps: { name: string; helper: Bone; lower: Bone; child: Bone; bindInv: Quaternion; radius: number; give: number }[] = [];
  private disposeDecals: (() => void) | null = null;
  private piecesKey = '';
  private decalKey = '';
  private readonly velocity = new Vector3();
  private readonly options: ArmorCharacterOptions;

  constructor(private readonly library: CharacterLibrary, look: CharacterLook, team: PlayerModel, options: ArmorCharacterOptions = {}) {
    this.options = options;
    this.look = look;
    this.team = team;
    this.root.name = 'ArmorCharacter';
    this.bones = buildSkeleton(ALL_JOINTS);
    const pelvis = this.bones.get('pelvis')!;
    this.root.add(pelvis);
    this.root.updateMatrixWorld(true);
    this.skeleton = new Skeleton(ALL_JOINTS.map((j) => this.bones.get(j.name)!));
    this.skin = this.skinFor(look);
    this.bodyKey = this.skin?.id ?? 'kit';
    this.applyBind(this.skin);
    this.lod.name = 'ArmorLod';
    this.root.add(this.lod);
    for (let level = 0; level < LOD_LEVELS; level += 1) {
      const mesh = new SkinnedMesh(undefined, level === 0 ? this.material : this.farMaterial);
      mesh.name = `ArmorMesh:lod${level}`;
      mesh.frustumCulled = true;
      // a live sun shadow on the lightmapped maps, where the renderer has shadows on
      mesh.castShadow = true;
      this.meshes.push(mesh);
    }
    for (const name of [...CAPE, ...TAIL]) {
      const bone = this.bones.get(name);
      if (bone) this.cloth.push({ bone, base: bone.quaternion.clone(), swing: 0, swingVel: 0, side: 0, sideVel: 0 });
    }
    for (const [name, parent] of Object.entries(CAP_HELPERS)) {
      const helper = this.bones.get(name);
      const lower = this.bones.get(parent);
      const child = lower?.children.find((c): c is Bone => (c as Bone).isBone && c !== helper);
      if (helper && lower && child) this.caps.push({ name, helper, lower, child, bindInv: lower.quaternion.clone().invert(), radius: 0,
        // mpfb spreads the knee blend over a long stretch, so the suit rounds in well past a one joint blend
        give: name.startsWith('knee') ? 2.5 : 1.5 });
    }
    // caps follow whatever posed the rig this frame (idle, swing, remote pose code), right before skinning
    const skeletonUpdate = this.skeleton.update.bind(this.skeleton);
    this.skeleton.update = () => {
      this.updateCaps();
      skeletonUpdate();
    };
    this.rig = buildArmRig(this.root);
    this.setLook(look, team);
    this.refreshLodDistances();
    live.add(this);
  }

  setLook(look: CharacterLook, team: PlayerModel = this.team): void {
    this.look = look;
    this.team = team;
    // keep what's on until the body it asks for is here (bodyChanged comes back)
    if (this.piecesKey && !this.library.hasBody(look.skin) && this.library.request?.(look.skin)) return;
    const skin = this.skinFor(look);
    const bodyKey = skin?.id ?? 'kit';
    if (bodyKey !== this.bodyKey) {
      this.bodyKey = bodyKey;
      this.skin = skin;
      this.applyBind(skin);
      this.rig?.pelvisRest?.copy(this.bones.get('pelvis')!.position);
      this.piecesKey = '';
      this.decalKey = '';
      this.refreshLodDistances();
    }
    if (skin) {
      this.skinMaterial.applyLook(look, team, this.options.toneMap);
      if (this.piecesKey !== `skin:${skin.id}`) {
        this.piecesKey = `skin:${skin.id}`;
        this.rebuildMeshes();
      }
      const skinDecals = `${skin.id}|${look.emblem}|${look.tag}|${look.accent}`;
      if (skinDecals !== this.decalKey) {
        this.decalKey = skinDecals;
        this.disposeDecals?.();
        this.disposeDecals = attachDecals(skin.anchors, look, this.bones, this.bindWorld, skin.id);
      }
      return;
    }
    this.material.applyLook(look, team, this.options.toneMap);
    this.farMaterial.applyLook(look, team, this.options.toneMap);
    const key = [look.helmet, look.arms, look.chest, look.legs, look.classItem].join('|');
    if (key !== this.piecesKey) {
      this.piecesKey = key;
      this.rebuildMeshes();
    }
    const decalKey = `${look.chest}|${look.emblem}|${look.tag}|${look.accent}`;
    if (decalKey !== this.decalKey) {
      this.decalKey = decalKey;
      this.disposeDecals?.();
      this.disposeDecals = attachDecals(this.library.anchors, look, this.bones, this.bindWorld);
    }
  }

  bodyChanged(body: BodyId): void {
    if (this.skin?.id === body) this.skinMaterial.setSkin(this.skin, detail !== 'low');
    else this.setLook(this.look);
  }

  /** the skin a look asks for, or whichever one stood in for it; null wears the kit */
  private skinFor(look: CharacterLook): SkinAsset | null {
    if (look.skin === 'kit') return null;
    const { skins } = this.library;
    return skins.get(look.skin) ?? skins.values().next().value ?? null;
  }

  /**
   * puts the skeleton in a body's bind pose: the skin's joint positions (or the
   * game's for the kit) with the shared bone orientations, so the rig's base
   * rotations stay valid. the inverses are model space, wherever the root is.
   */
  private applyBind(skin: SkinAsset | null): void {
    const bind = bindPose(skin?.joints ?? ALL_JOINTS);
    const byName = new Map(bind.map((j) => [j.name, j]));
    for (const joint of bind) {
      const bone = this.bones.get(joint.name);
      if (!bone) continue;
      const parent = joint.parent ? byName.get(joint.parent) : undefined;
      if (parent) {
        const parentInv = parent.quaternion.clone().invert();
        bone.position.copy(joint.position).sub(parent.position).applyQuaternion(parentInv);
        bone.quaternion.copy(parentInv.multiply(joint.quaternion));
      } else {
        bone.position.copy(joint.position);
        bone.quaternion.copy(joint.quaternion);
      }
      bone.scale.copy(ONE);
      this.bindWorld.set(joint.name, new Matrix4().compose(joint.position, joint.quaternion, ONE));
    }
    this.skeleton.boneInverses = ALL_JOINTS.map((j) => this.bindWorld.get(j.name)!.clone().invert());
    if (!skin) {
      // the inverses are the plain bind pose, so these scales reshape the skinned kit
      for (const side of ['l', 'r']) this.bones.get(`leg_upper_${side}`)!.scale.setScalar(LEG_SCALE);
      this.bones.get('spine_0')!.scale.setScalar(UPPER_SCALE);
      this.bones.get('head_0')!.scale.setScalar(HEAD_SCALE);
      // lift the hips by what the longer legs add, so the feet stay on the floor
      const hip = this.bindWorld.get('leg_upper_l')!.elements[13];
      this.bones.get('pelvis')!.position.y += hip * (LEG_SCALE - 1);
    }
    this.root.updateMatrixWorld(true);
    for (const cap of this.caps) cap.bindInv.copy(cap.lower.quaternion).invert();
  }

  /** world-space velocity for the cloth, m/s */
  setVelocity(velocity: Vector3 | readonly [number, number, number]): void {
    if (velocity instanceof Vector3) this.velocity.copy(velocity);
    else this.velocity.set(velocity[0], velocity[1], velocity[2]);
  }

  setLight(light: SH9Sample | null): void {
    this.bounce.set(light);
  }

  update(dt: number, nowSec: number): void {
    if (this.rig && this.options.pose === 'menu') {
      applyMenuIdlePose(this.rig, nowSec, this.skin?.id ?? 'kit');
    } else if (this.rig && this.options.pose !== 'none') {
      applyKnifeIdlePose(this.rig, Math.sin(nowSec * 1.43));
    }
    this.updateCloth(Math.min(dt, 0.05), nowSec);
  }

  /**
   * each cap helper undoes half its joint's bend, so it sits at the mid angle
   * between the two limbs, and sinks into the bend as far as the linearly blended
   * undersuit under it rounds in (a multiple of r (1 - cos(bend / 2))), so no gap opens.
   */
  private updateCaps(): void {
    for (const cap of this.caps) {
      capRel.copy(cap.bindInv).multiply(cap.lower.quaternion).invert();
      cap.helper.quaternion.identity().slerp(capRel, 0.5);
      cap.lower.getWorldPosition(capPivot);
      cap.lower.parent!.getWorldPosition(capUp).sub(capPivot).normalize();
      cap.child.getWorldPosition(capDown).sub(capPivot).normalize();
      const bend = Math.PI - capUp.angleTo(capDown);
      const sink = cap.give * cap.radius * (1 - Math.cos(bend / 2));
      capUp.add(capDown);
      if (capUp.lengthSq() > 1e-8 && sink > 0) {
        // world offset into the lower bone's frame (bones carry no scale)
        cap.lower.getWorldQuaternion(capQ);
        capUp.normalize().multiplyScalar(sink).applyQuaternion(capQ.invert());
        cap.helper.position.copy(capUp);
      } else {
        cap.helper.position.set(0, 0, 0);
      }
      cap.helper.updateMatrixWorld(true);
    }
  }

  /** triangles drawn at a lod, for budgets and tests */
  triangles(level = 0): number {
    const index = this.meshes[level]?.geometry.index;
    return index ? index.count / 3 : 0;
  }

  refreshLodDistances(): void {
    if (this.skin) {
      // low skips the normal map, like the low preset's world
      this.skinMaterial.setSkin(this.skin, detail !== 'low');
      for (const mesh of this.meshes) mesh.material = this.skinMaterial;
    } else {
      // low draws plain shading without the baked atlas (like the low preset's world, no normal maps):
      // on weak and software gl the per pixel atlas fetches cost more than the triangles
      const atlas = detail === 'low' ? null : this.library.atlas;
      for (const material of [this.material, this.farMaterial]) {
        if ((material.normalMap ?? null) !== (atlas?.normal ?? null)) material.setAtlas(atlas);
      }
      // far lods always skip the fine noise; low skips it up close too
      this.meshes[0].material = detail === 'low' ? this.farMaterial : this.material;
      for (let level = 1; level < this.meshes.length; level += 1) this.meshes[level].material = this.farMaterial;
    }
    const pinned = this.options.lod;
    this.lod.levels.length = 0;
    for (const mesh of this.meshes) mesh.removeFromParent();
    if (pinned !== undefined && pinned !== 'auto') {
      this.lod.addLevel(this.meshes[pinned], 0);
      return;
    }
    const [d1, d2] = LOD_DISTANCES[detail];
    this.lod.addLevel(this.meshes[0], 0);
    this.lod.addLevel(this.meshes[1], d1);
    this.lod.addLevel(this.meshes[2], d2);
  }

  dispose(): void {
    live.delete(this);
    this.disposeDecals?.();
    this.disposeDecals = null;
    this.material.dispose();
    this.farMaterial.dispose();
    this.skinMaterial.dispose();
    // the bone texture
    this.skeleton.dispose();
    this.root.removeFromParent();
  }

  private rebuildMeshes(): void {
    const skin = this.skin;
    for (let level = 0; level < LOD_LEVELS; level += 1) {
      const key = `${this.piecesKey}|${level}`;
      const geometry = skin ? skin.geometries[level] : this.library.merged(key, () => mergeParts(this.collect(level)));
      const mesh = this.meshes[level];
      geometry.boundingSphere = BOUNDS.clone();
      geometry.boundingBox = BOUNDS_BOX.clone();
      mesh.geometry = geometry;
      // a skinned mesh otherwise skins every vertex on the cpu once to find its bounds
      mesh.boundingSphere = BOUNDS.clone();
      mesh.boundingBox = BOUNDS_BOX.clone();
      // the skeleton's inverses come from the bind pose at construction, so an
      // identity bind matrix is right wherever the root is now
      mesh.bind(this.skeleton, new Matrix4());
    }
    this.measureCaps(skin ? skin.parts[0] : this.collect(0));
  }

  /** each cap's centre distance from its pivot, from the plates riding it (sets size their caps differently) */
  private measureCaps(parts: PartMesh[]): void {
    for (const cap of this.caps) {
      const index = this.skeleton.bones.indexOf(cap.helper);
      const pivot = new Vector3().setFromMatrixPosition(this.bindWorld.get(cap.name)!);
      const centre = new Vector3();
      let n = 0;
      for (const part of parts) {
        if (part.skinIndex[0] !== index || part.skinWeight[0] < 0.99) continue;
        for (let i = 0; i < part.position.length; i += 3) {
          centre.x += part.position[i];
          centre.y += part.position[i + 1];
          centre.z += part.position[i + 2];
          n += 1;
        }
      }
      if (n) cap.radius = centre.multiplyScalar(1 / n).distanceTo(pivot);
    }
  }

  private collect(level: number): PartMesh[] {
    const parts: PartMesh[] = [...this.library.get('body', 'core', level)];
    for (const slot of ARMOR_SLOTS) {
      const piece = this.look[slot];
      if (piece === 'none') continue;
      let list = this.library.get(slot, piece, level);
      // a library without this set yet falls back to the house set
      if (list.length === 0) list = this.library.get(slot, 'strafe', level);
      parts.push(...list);
    }
    return parts;
  }

  private updateCloth(dt: number, nowSec: number): void {
    if (this.cloth.length === 0 || dt <= 0) return;
    // velocity in the character's frame (it faces +z)
    this.root.getWorldQuaternion(tmpQ);
    tmpV.copy(this.velocity).applyQuaternion(tmpQ.invert());
    const forward = MathUtils.clamp(tmpV.z / 8, -1, 1.5);
    const lateral = MathUtils.clamp(tmpV.x / 8, -1, 1);
    const falling = MathUtils.clamp(-tmpV.y / 10, -0.6, 1);
    for (let i = 0; i < this.cloth.length; i += 1) {
      const c = this.cloth[i];
      const depth = c.bone.name.startsWith('cape') ? i : i - CAPE.length;
      const idle = Math.sin(nowSec * 1.3 + depth * 0.7) * 0.035 + Math.sin(nowSec * 2.9 + depth) * 0.012;
      const targetSwing = MathUtils.clamp(0.06 + forward * 0.5 + falling * 0.35 + idle, -0.15, 1.1) * (depth === 0 ? 0.6 : 0.35);
      const targetSide = MathUtils.clamp(-lateral * 0.45 + idle * 0.5, -0.45, 0.45) * (depth === 0 ? 0.6 : 0.35);
      // a damped spring per bone, lower bones lag a little more
      const k = 38 - depth * 6;
      const damp = 9 - depth;
      c.swingVel += ((targetSwing - c.swing) * k - c.swingVel * damp) * dt;
      c.swing += c.swingVel * dt;
      c.sideVel += ((targetSide - c.side) * k - c.sideVel * damp) * dt;
      c.side += c.sideVel * dt;
      // cloth bones point down local x; local y is the model's +x and local z its +z
      c.bone.quaternion
        .copy(c.base)
        .multiply(tmpQ.setFromAxisAngle(AXIS_Y, c.swing))
        .multiply(new Quaternion().setFromAxisAngle(AXIS_Z, c.side));
    }
  }
}
