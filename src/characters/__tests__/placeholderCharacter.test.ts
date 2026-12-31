import { Color, Group, Mesh, MeshStandardMaterial, type Object3D } from 'three';
import { describe, expect, it } from 'vitest';
import { attachKnifeModel } from '../../multiplayer/playerRig';
import { createCharacterSync } from '../CharacterFactory';
import { defaultLook } from '../look';

const RED = { ...defaultLook('terrorist'), primary: '#ff0000' };
const BLUE = { ...defaultLook('terrorist'), primary: '#0000ff' };

function bodyColors(root: Object3D): string[] {
  const out: string[] = [];
  root.traverse((node) => {
    if (node instanceof Mesh && node.name !== 'knife_mesh') out.push((node.material as MeshStandardMaterial).color.getHexString());
  });
  return out;
}

function knifeTemplate(): { template: Group; material: MeshStandardMaterial } {
  const material = new MeshStandardMaterial({ color: 0x808080 });
  const mesh = new Mesh(undefined, material);
  mesh.name = 'knife_mesh';
  const template = new Group();
  template.add(mesh);
  return { template, material };
}

/** the fallback body, worn when the armor library can't be fetched */
describe('placeholder character', () => {
  it('a look always gives the same colours, whatever was worn before', () => {
    const fresh = createCharacterSync(null, BLUE, 'terrorist', { pose: 'none' });
    const changed = createCharacterSync(null, RED, 'terrorist', { pose: 'none' });
    for (const look of [BLUE, RED, RED, BLUE]) changed.setLook(look);
    expect(bodyColors(changed.root)).toEqual(bodyColors(fresh.root));
  });

  it('never paints the shared knife in the hand', () => {
    const { template, material } = knifeTemplate();
    const character = createCharacterSync(null, RED, 'terrorist', { pose: 'none' });
    attachKnifeModel(character.rig!.rightWeaponHand, template);
    character.setLook(BLUE);
    expect(material.color.equals(new Color(0x808080))).toBe(true);
  });

  it('a side change keeps the skeleton and the knife, and takes the new side\'s body', () => {
    const { template, material } = knifeTemplate();
    const character = createCharacterSync(null, RED, 'terrorist', { pose: 'none' });
    const rig = character.rig!;
    attachKnifeModel(rig.rightWeaponHand, template);
    let knifeFreed = false;
    material.addEventListener('dispose', () => { knifeFreed = true; });

    character.setLook(RED, 'counterterrorist');
    expect(character.rig).toBe(rig);
    let hand: Object3D | null = rig.rightWeaponHand;
    while (hand && hand !== character.root) hand = hand.parent;
    expect(hand).toBe(character.root);
    expect(rig.rightWeaponHand.getObjectByName('RemoteKnifeModel')).toBeTruthy();
    expect(knifeFreed).toBe(false);
    expect(bodyColors(character.root)).toEqual(bodyColors(createCharacterSync(null, RED, 'counterterrorist', { pose: 'none' }).root));
  });

  it('dispose frees the body it made', () => {
    const character = createCharacterSync(null, RED, 'terrorist', { pose: 'none' });
    let live = 0;
    const resources = new Set<{ addEventListener(type: 'dispose', fn: () => void): void }>();
    character.root.traverse((node) => {
      if (node instanceof Mesh) resources.add(node.geometry).add(node.material);
    });
    for (const resource of resources) {
      live += 1;
      resource.addEventListener('dispose', () => { live -= 1; });
    }
    expect(live).toBeGreaterThan(20);
    character.dispose();
    expect(live).toBe(0);
  });
});
