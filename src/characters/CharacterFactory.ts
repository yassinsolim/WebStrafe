import { type BufferGeometry, Color, Group, Mesh, type MeshStandardMaterial } from 'three';
import type { PlayerModel } from '../network/types';
import { createPlayerModel } from '../multiplayer/ProceduralPlayer';
import { applyKnifeIdlePose, applyMenuIdlePose, buildArmRig, type ArmRig } from '../multiplayer/playerRig';
import { ArmorCharacter, redressCharacters } from './ArmorCharacter';
import { CharacterLibrary } from './library';
import type { CharacterLook } from './look';
import { BODIES, SKINS, type BodyId, type CharacterToneMap } from './catalog';
import { loadSkin, loadSkinDetail } from './skins';
import type { SH9Sample } from '../world/sh9Probes';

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
  /** the map's baked light where it stands, null for the open sky and the full sun */
  setLight(light: SH9Sample | null): void;
  dispose(): void;
}

interface BodyLoad {
  /** good enough to show (a skin's fine detail may still be on its way) */
  shown: Promise<boolean>;
  /** everything there is */
  complete: Promise<boolean>;
}

let library = new CharacterLibrary();
library.request = requestBody;
const loads = new Map<BodyId, BodyLoad>();
const missing = new Set<BodyId>();

/**
 * bodies load one by one, a player on a slow link only waits for the one worn
 * in front of them: a skin is about 1 mb, the armor kit 9.
 */
function loadBody(body: BodyId): BodyLoad {
  const running = loads.get(body);
  if (running) return running;
  const shown = fetchBody(body).then(
    () => true,
    (error: unknown) => {
      // eslint-disable-next-line no-console
      console.warn(`[Characters] ${body} failed to load:`, error);
      missing.add(body);
      return false;
    },
  );
  const load: BodyLoad = {
    shown: shown.then((ok) => {
      redressCharacters(body);
      return ok;
    }),
    complete: shown.then(async (ok) => {
      const skin = body === 'kit' ? undefined : library.skins.get(body);
      if (!skin) return ok;
      // without the detail the skin still wears its colours
      await loadSkinDetail(skin).catch(() => undefined);
      redressCharacters(body);
      return ok;
    }),
  };
  loads.set(body, load);
  return load;
}

async function fetchBody(body: BodyId): Promise<void> {
  if (body === 'kit') await library.loadKit();
  else library.skins.set(body, await loadSkin(body));
}

/** a body and what stands in when it can't be loaded: the other operators, never the big kit */
const candidates = (body: BodyId): BodyId[] => [body, ...SKINS.filter((id) => id !== body)];

function requestBody(body: BodyId): boolean {
  const wanted = candidates(body).find((id) => !missing.has(id));
  if (!wanted || library.hasBody(wanted)) return false;
  void loadBody(wanted);
  return true;
}

/**
 * loads one body (or a stand-in) and resolves with the library, or null when
 * none can be fetched: callers then fall back to the old procedural soldiers.
 * `detail: false` settles as soon as it can be shown.
 */
export async function loadCharacterBody(body: BodyId, { detail = true } = {}): Promise<CharacterLibrary | null> {
  for (const id of candidates(body)) {
    const load = loadBody(id);
    if (await (detail ? load.complete : load.shown)) return library;
  }
  return null;
}

/** every body there is (dev tools; the game loads them one by one) */
export async function loadCharacterLibrary(): Promise<CharacterLibrary | null> {
  const loaded = await Promise.all(BODIES.map((body) => loadBody(body).complete));
  return loaded.some(Boolean) ? library : null;
}

/** test and tooling hook: use an already loaded library */
export function provideCharacterLibrary(provided: CharacterLibrary | null): void {
  library = provided ?? new CharacterLibrary();
  loads.clear();
  missing.clear();
  for (const body of BODIES) {
    const shown = Promise.resolve(library.hasBody(body));
    loads.set(body, { shown, complete: shown });
    if (!library.hasBody(body)) missing.add(body);
  }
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

  /** only stands in for a moment, the scene's own lights will do */
  setLight(): void {}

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
  return createCharacterSync(await loadCharacterBody(look.skin, { detail: false }), look, team, options);
}
