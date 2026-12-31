import { Bone, Group } from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FirstPersonArmor } from '../fpArmor';
import { defaultLook } from '../look';

const { loadAsync, loadCharacterLibrary } = vi.hoisted(() => ({ loadAsync: vi.fn(), loadCharacterLibrary: vi.fn() }));
vi.mock('../../assets/gltfLoader', () => ({ sharedGltfLoader: () => ({ loadAsync }) }));
vi.mock('../CharacterFactory', () => ({ loadCharacterLibrary }));

const wearing = { ...defaultLook(), skin: 'drifter' as const };

function armsRoot(): Group {
  const root = new Group();
  root.add(new Bone());
  return root;
}

describe('first-person skin arms after a failed load', () => {
  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    loadAsync.mockReset().mockResolvedValue({ scene: new Group() });
    loadCharacterLibrary.mockReset().mockResolvedValue({ skins: new Map() });
  });
  afterEach(() => vi.restoreAllMocks());

  it('asks again on the next look when the download failed', async () => {
    loadAsync.mockRejectedValueOnce(new Error('offline'));
    const armor = new FirstPersonArmor();
    armor.attach(armsRoot());
    armor.setLook(wearing);
    await armor.ready;
    armor.setLook(wearing);
    await armor.ready;
    expect(loadAsync).toHaveBeenCalledTimes(2);
  });

  it('asks again when the character library was missing', async () => {
    loadCharacterLibrary.mockResolvedValueOnce(null);
    const armor = new FirstPersonArmor();
    armor.attach(armsRoot());
    armor.setLook(wearing);
    await armor.ready;
    armor.setLook(wearing);
    await armor.ready;
    expect(loadAsync).toHaveBeenCalledTimes(2);
  });

  it('downloads once when the load went through', async () => {
    const armor = new FirstPersonArmor();
    armor.attach(armsRoot());
    armor.setLook(wearing);
    await armor.ready;
    armor.setLook(wearing);
    await armor.ready;
    expect(loadAsync).toHaveBeenCalledTimes(1);
  });
});
