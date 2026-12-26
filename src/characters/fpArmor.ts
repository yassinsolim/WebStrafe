import { BufferAttribute, type Mesh, MeshStandardMaterial, type Object3D, type Texture } from 'three';
import { ArmorMaterial } from './armorMaterial';
import type { SkinId } from './catalog';
import { MATERIAL_SLOTS, type MaterialSlot } from './library';
import { defaultLook, type CharacterLook } from './look';
import type { PlayerModel } from '../network/types';

/** primitives of arms.glb are named fp_<set>_<slot>, set = core or an armor set id */
const PART = /^fp_([a-z]+)_([a-z]+)$/;

interface ArmsPart {
  mesh: Mesh;
  set: string;
}

/**
 * paints the dedicated first-person tactical gloves and sleeves (`arms.glb`,
 * built by `tools/blender/arms`). Every look (whether whole-body skin or
 * piece-by-piece kit) uses this high-craft first-person rig so hands stay
 * anatomically proportioned, wrist grips stay exact, and the dive watch sits
 * cleanly on the left wrist. `look.arms` selects the glove/sleeve style kit,
 * primary paints the leather/sleeve panels, secondary tints the neoprene/cloth
 * base, and accent dyes the stitched piping trim.
 */
export class FirstPersonArmor {
  private readonly material = new ArmorMaterial();
  private readonly parts: ArmsPart[] = [];
  private look: CharacterLook = defaultLook();
  private team: PlayerModel = 'terrorist';
  private watch: Object3D | null = null;
  /** settles once first-person arms are ready (tests, tooling) */
  public ready: Promise<void> = Promise.resolve();

  attach(armsRoot: Object3D): void {
    let atlas: { normal: Texture; orm: Texture } | null = null;
    armsRoot.traverse((node) => {
      const mesh = node as Mesh;
      if (!mesh.isMesh || Array.isArray(mesh.material)) return;
      const source = mesh.material;
      const match = PART.exec(source.name);
      if (!match) return;
      const slot = MATERIAL_SLOTS.indexOf(match[2] as MaterialSlot);
      if (slot < 0) return;
      if (!atlas && source instanceof MeshStandardMaterial && source.normalMap && source.aoMap) {
        atlas = { normal: source.normalMap, orm: source.aoMap };
      }
      const geometry = mesh.geometry;
      const count = geometry.getAttribute('position').count;
      geometry.setAttribute('aSlot', new BufferAttribute(new Float32Array(count).fill(slot), 1));
      // ao and edge wear live in the atlas, the per-vertex pair stays neutral
      const occlusion = new Float32Array(count * 2);
      for (let i = 0; i < count; i += 1) occlusion[i * 2] = 1;
      geometry.setAttribute('aOcclusion', new BufferAttribute(occlusion, 2));
      mesh.material = this.material;
      this.parts.push({ mesh, set: match[1] });
    });
    this.material.setAtlas(atlas);
    this.watch = armsRoot.getObjectByName('watch') ?? null;
    this.setLook(this.look, this.team);
  }

  setLook(look: CharacterLook, team: PlayerModel = this.team): void {
    this.look = look;
    this.team = team;
    this.material.applyLook(look, team);
    this.sync();
  }

  /** shows the dedicated first-person tactical gloves and sleeves (arms.glb) */
  private sync(): void {
    const look = this.look;
    for (const part of this.parts) part.mesh.visible = part.set === 'core' || part.set === look.arms;
    if (this.watch) this.watch.visible = look.watch;
  }

  /** the skin whose arms are showing, null when using the dedicated tactical arms rig */
  shownSkin(): SkinId | null {
    return null;
  }

  /** the arms parts showing now (tests, tooling) */
  visibleSets(): string[] {
    return [...new Set(this.parts.filter((p) => p.mesh.visible).map((p) => p.set))].sort();
  }

  /** every kit the arms file carries */
  sets(): string[] {
    return [...new Set(this.parts.map((p) => p.set))].sort();
  }

  get armorMaterial(): ArmorMaterial {
    return this.material;
  }
}
