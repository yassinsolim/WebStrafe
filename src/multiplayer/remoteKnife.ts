import { Group, Mesh, type Object3D, Scene, Vector3 } from 'three';
import { loadGlb } from '../assets/gltfLoader';
import { getKnife, type KnifeId } from '../combat/knives';
import { buildProceduralKnife, disposeProceduralKnife, KNIFE_NODES } from '../cosmetics/ProceduralKnife';
import { applyKnifeFinish } from '../cosmetics/finishes/applyFinish';
import type { KnifeCosmetic } from '../network/cosmetics';
import { gripKindFor } from '../viewmodel/knifeGrips';
import { attachKnifeModel } from './playerRig';

/** knife remote players hold when they haven't picked one */
export const DEFAULT_REMOTE_KNIFE: KnifeId = 'bayonet';
const CACHE_LIMIT = 12;

interface KnifeTemplate {
  root: Group;
  /** what players hold (or held, until the next check) */
  clones: WeakRef<Object3D>[];
}

const templates = new Map<string, KnifeTemplate>();

export function remoteKnifeKey(cosmetic: KnifeCosmetic | undefined): string {
  if (!cosmetic) return `${DEFAULT_REMOTE_KNIFE}|vanilla`;
  const wear = cosmetic.wear === undefined ? '' : cosmetic.wear.toFixed(2);
  return `${cosmetic.id}|${cosmetic.finish ?? 'vanilla'}|${wear}|${cosmetic.seed ?? ''}`;
}

/**
 * a hand-ready knife template for a player's pick: grip socket at the origin,
 * blade along the hand bone's pointing axis (the same hold attachKnifeModel expects).
 * templates are cached per pick; setRemoteKnife clones them.
 */
function remoteKnifeTemplate(cosmetic: KnifeCosmetic | undefined): KnifeTemplate {
  const key = remoteKnifeKey(cosmetic);
  const cached = templates.get(key);
  if (cached) return cached;
  const def = getKnife(cosmetic?.id ?? DEFAULT_REMOTE_KNIFE);
  const knife = buildProceduralKnife(def);
  knife.updateMatrixWorld(true);
  const grip = knife.getObjectByName(KNIFE_NODES.grip);
  if (grip) knife.position.sub(grip.getWorldPosition(new Vector3()));
  if (cosmetic?.finish && cosmetic.finish !== 'vanilla') {
    applyKnifeFinish(knife, { finishId: cosmetic.finish, wear: cosmetic.wear ?? 0.05, seed: cosmetic.seed ?? 0 });
  }
  const wrapper = new Group();
  wrapper.name = 'RemoteKnifeTemplate';
  wrapper.rotation.set(0, 0, Math.PI / 2);
  wrapper.add(knife);
  wrapper.traverse((child) => {
    child.frustumCulled = false;
    if (child instanceof Mesh) {
      child.castShadow = false;
      child.receiveShadow = false;
    }
  });
  const holder = new Group();
  // how the fist holds it (ring knives upside down, push daggers with the bar across the palm), playerRig seats it
  holder.userData.grip = gripKindFor(def);
  holder.add(wrapper);
  freeUnusedTemplates();
  const template: KnifeTemplate = { root: holder, clones: [] };
  templates.set(key, template);
  return template;
}

/** past the limit, the oldest templates go unless a player still holds a clone (clones share the geometry and materials) */
function freeUnusedTemplates(): void {
  for (const [key, template] of templates) {
    if (templates.size < CACHE_LIMIT) return;
    dropUnworn(template);
    if (template.clones.length > 0) continue;
    templates.delete(key);
    disposeProceduralKnife(template.root);
  }
}

function dropUnworn(template: KnifeTemplate): void {
  template.clones = template.clones.filter((ref) => {
    let top = ref.deref();
    while (top?.parent) top = top.parent;
    return top instanceof Scene;
  });
}

/** swaps the knife on a remote player's weapon hand for their current pick */
export function setRemoteKnife(handBone: Object3D, cosmetic: KnifeCosmetic | undefined): void {
  const old = handBone.getObjectByName('RemoteKnifeModel');
  old?.removeFromParent();
  const template = remoteKnifeTemplate(cosmetic);
  attachKnifeModel(handBone as Parameters<typeof attachKnifeModel>[0], template.root);
  const worn = handBone.getObjectByName('RemoteKnifeModel');
  dropUnworn(template);
  if (worn) template.clones.push(new WeakRef(worn));
}

const KATANA_URL = '/viewmodels/v2/katana.glb';
let katanaTemplate: Group | null = null;
let katanaLoading = false;
/** callers ask on every snapshot, a missing file must not be fetched that often */
const KATANA_RETRY_MS = 10_000;
let katanaRetryAt = 0;

/** the viewmodel katana (grip socket at its origin, knife frame), loaded once; null until it arrives */
export function remoteKatanaTemplate(): Group | null {
  if (!katanaTemplate && !katanaLoading && performance.now() >= katanaRetryAt) {
    katanaLoading = true;
    loadGlb(KATANA_URL).then((gltf) => {
      const wrapper = new Group();
      wrapper.name = 'RemoteKatanaTemplate';
      // same hold as the knives: knife +x along the hand bone's pointing axis
      wrapper.rotation.set(0, 0, Math.PI / 2);
      wrapper.add(gltf.scene);
      wrapper.traverse((child) => {
        child.frustumCulled = false;
        if (child instanceof Mesh) {
          child.castShadow = false;
          child.receiveShadow = false;
        }
      });
      const holder = new Group();
      holder.add(wrapper);
      katanaTemplate = holder;
    }).catch(() => {
      katanaLoading = false;
      katanaRetryAt = performance.now() + KATANA_RETRY_MS;
    });
  }
  return katanaTemplate;
}

/** puts the katana in a remote player's weapon hand; false while it is still loading */
export function setRemoteKatana(handBone: Object3D): boolean {
  const template = remoteKatanaTemplate();
  if (!template) return false;
  handBone.getObjectByName('RemoteKnifeModel')?.removeFromParent();
  attachKnifeModel(handBone as Parameters<typeof attachKnifeModel>[0], template);
  return true;
}
