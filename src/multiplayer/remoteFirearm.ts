import type { Bone, Group, Object3D } from 'three';
import { loadGlb } from '../assets/gltfLoader';
import type { FirearmId } from './firearmPose';

// cut-down copies of the first person guns (tools/characters/build-remote-weapons.ts)
const URLS: Record<FirearmId, string> = {
  awp: '/characters/weapons/awp.glb',
  deagle: '/characters/weapons/deagle.glb',
};
const templates = new Map<FirearmId, Group>();
const loading = new Map<FirearmId, Promise<void>>();

function loadRemoteFirearm(weapon: FirearmId): Promise<void> {
  let pending = loading.get(weapon);
  if (!pending) {
    pending = loadGlb(URLS[weapon]).then(
      ({ scene }) => void templates.set(weapon, scene),
      // the next player who draws it asks again
      () => void loading.delete(weapon),
    );
    loading.set(weapon, pending);
  }
  return pending;
}

/** has the guns ready before the first player draws one */
export async function preloadRemoteFirearms(): Promise<void> {
  await Promise.all([loadRemoteFirearm('awp'), loadRemoteFirearm('deagle')]);
}

/** the guns loaded so far (grip at the origin, barrel -z, metres), for a shader warm-up */
export function loadedRemoteFirearms(): Iterable<Group> {
  return templates.values();
}

/**
 * puts a gun in a remote player's weapon hand in place of what it held; every
 * copy shares its mesh and material. null while it is still loading
 */
export function setRemoteFirearm(handBone: Bone, weapon: FirearmId): Object3D | null {
  const template = templates.get(weapon);
  if (!template) {
    void loadRemoteFirearm(weapon);
    return null;
  }
  handBone.getObjectByName('RemoteKnifeModel')?.removeFromParent();
  const gun = template.clone();
  // whatever goes in the hand next looks for it by this name
  gun.name = 'RemoteKnifeModel';
  handBone.add(gun);
  return gun;
}
