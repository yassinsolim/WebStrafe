import { type BufferGeometry, Color, Group, Mesh, type MeshStandardMaterial } from 'three';
import type { PlayerModel } from '../network/types';
import { createPlayerModel } from '../multiplayer/ProceduralPlayer';
import { applyKnifeIdlePose, applyMenuIdlePose, buildArmRig, type ArmRig } from '../multiplayer/playerRig';
import { ArmorCharacter } from './ArmorCharacter';
import { CharacterLibrary } from './library';
import type { CharacterLook } from './look';
import type { CharacterToneMap } from './catalog';
import { loadSkins } from './skins';

export interface CharacterOptions {
  /**
   * 'stance' holds the combat knife idle and breathes on update, 'menu' plays the
   * relaxed menu idle (knife low, the odd twirl), 'none' leaves the bones to the caller
   */
  pose?: 'stance' | 'menu' | 'none';
  /** pin a level of detail, default switches by camera distance */
  lod?: 0 | 1 | 2 | 'auto';
  /** the menu stages tone map with aces, the world with the map's grade (default) */
  toneMap?: CharacterToneMap;
}

/** one dressed character. feet at y = 0, facing +z, left side on +x */
export interface CharacterHandle {
  readonly root: Group;
  readonly rig: ArmRig | null;
  readonly look: CharacterLook;
  readonly team: PlayerModel;
  /** swaps pieces and paint in place; the skeleton and its pose survive */
  setLook(look: CharacterLook, team?: PlayerModel): void;
  /** idle breathing and cloth sway */
  update(dt: number, nowSec: number): void;
  dispose(): void;
}

let libraryPromise: Promise<CharacterLibrary | null> | null = null;

/**
 * loads the armor library once (about 1-2 MB). resolves null when it can't be
 * fetched, callers then fall back to the old procedural soldiers.
 */
export function loadCharacterLibrary(): Promise<CharacterLibrary | null> {
  libraryPromise ??= Promise.all([CharacterLibrary.load(), loadSkins()])
    .then(([library, skins]) => {
      library.skins = skins;
      return library;
    })
    .catch((error: unknown) => {
      // eslint-disable-next-line no-console
      console.warn('[Characters] armor library failed to load, using fallback models:', error);
      return null;
    });
  return libraryPromise;
}

/** test and tooling hook: use an already loaded library */
export function provideCharacterLibrary(library: CharacterLibrary | null): void {
  libraryPromise = Promise.resolve(library);
}

// fallback when the library is missing: the old procedural body, tinted
class PlaceholderCharacter implements CharacterHandle {
  public readonly root = new Group();
  public readonly rig: ArmRig | null;
  public look: CharacterLook;
  public team: PlayerModel;
  private readonly model: Group;
  /** the body's own meshes; the hand may hold a knife too, which isn't ours to paint or free */
  private body: BodyMesh[];
  /** untinted palette colour of every body material */
  private readonly paletteColors = new Map<MeshStandardMaterial, Color>();

  constructor(look: CharacterLook, team: PlayerModel, private readonly options: CharacterOptions) {
    this.look = look;
    this.team = team;
    this.root.name = 'Character';
    this.model = createPlayerModel(team);
    this.root.add(this.model);
    this.rig = buildArmRig(this.model);
    this.body = bodyMeshes(this.model);
    this.tint();
  }

  setLook(look: CharacterLook, team: PlayerModel = this.team): void {
    this.look = look;
    if (team !== this.team) {
      this.team = team;
      this.swapBody();
    }
    this.tint();
  }

  update(_dt: number, nowSec: number): void {
    if (!this.rig || this.options.pose === 'none') return;
    if (this.options.pose === 'menu') applyMenuIdlePose(this.rig, nowSec);
    else applyKnifeIdlePose(this.rig, Math.sin(nowSec * 1.4));
  }

  dispose(): void {
    this.freeBody();
    this.root.removeFromParent();
    this.root.clear();
  }

  /** the other side's body on the same bones: callers hold on to the rig and to what the hand carries */
  private swapBody(): void {
    this.freeBody();
    this.body = bodyMeshes(createPlayerModel(this.team));
    for (const mesh of this.body) this.model.getObjectByName(mesh.parent!.name)!.add(mesh);
  }

  private freeBody(): void {
    for (const mesh of this.body) {
      mesh.removeFromParent();
      mesh.geometry.dispose();
    }
    for (const material of this.paletteColors.keys()) material.dispose();
    this.body = [];
    this.paletteColors.clear();
  }

  private tint(): void {
    const primary = new Color(this.look.primary);
    for (const { material } of this.body) {
      let palette = this.paletteColors.get(material);
      if (!palette) {
        palette = material.color.clone();
        this.paletteColors.set(material, palette);
      }
      material.color.lerpColors(palette, primary, 0.35);
    }
  }
}

type BodyMesh = Mesh<BufferGeometry, MeshStandardMaterial>;

function bodyMeshes(model: Group): BodyMesh[] {
  const out: BodyMesh[] = [];
  model.traverse((node) => {
    if (node instanceof Mesh) out.push(node as BodyMesh);
  });
  return out;
}

/** builds a character right away from a loaded library (or the fallback when null) */
export function createCharacterSync(
  library: CharacterLibrary | null,
  look: CharacterLook,
  team: PlayerModel,
  options: CharacterOptions = {},
): CharacterHandle {
  const opts: CharacterOptions = { pose: 'stance', ...options };
  return library ? new ArmorCharacter(library, look, team, opts) : new PlaceholderCharacter(look, team, opts);
}

export async function createCharacter(
  look: CharacterLook,
  team: PlayerModel,
  options: CharacterOptions = {},
): Promise<CharacterHandle> {
  return createCharacterSync(await loadCharacterLibrary(), look, team, options);
}
