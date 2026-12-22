import { Bone, Mesh, type Object3D, Scene } from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { KnifeCosmetic } from '../../network/cosmetics';

const loadAsync = vi.hoisted(() => vi.fn());
vi.mock('../../assets/gltfLoader', () => ({ sharedGltfLoader: () => ({ loadAsync }) }));

const pick = (seed: number): KnifeCosmetic => ({ id: 'karambit', finish: 'case_hardened', wear: 0.1, seed });

function meshes(root: Object3D): Mesh[] {
  const out: Mesh[] = [];
  root.traverse((node) => { if (node instanceof Mesh) out.push(node); });
  return out;
}

let remote: typeof import('../remoteKnife');
let finishes: typeof import('../../cosmetics/finishes/finishMaterials');
beforeEach(async () => {
  vi.resetModules();
  loadAsync.mockReset();
  remote = await import('../remoteKnife');
  finishes = await import('../../cosmetics/finishes/finishMaterials');
});
afterEach(() => vi.useRealTimers());

describe('remote knives', () => {
  it('a finished knife clones without serialising its original materials', () => {
    const hand = new Bone();
    remote.setRemoteKnife(hand, pick(1));
    const worn = meshes(hand);
    expect(worn.some((mesh) => [mesh.material].flat().some((m) => finishes.isKnifeFinishMaterial(m)))).toBe(true);
    // Object3D.clone runs userData through JSON, a material in there is written out per clone
    for (const mesh of worn) expect(JSON.stringify(mesh.userData).length).toBeLessThan(500);
  });

  it('knives nobody holds any more give their materials and geometry back', () => {
    const scene = new Scene();
    const hand = new Bone();
    const kept = new Bone();
    scene.add(hand, kept);
    remote.setRemoteKnife(kept, pick(1000));
    let keptFreed = 0;
    for (const mesh of meshes(kept)) mesh.geometry.addEventListener('dispose', () => { keptFreed += 1; });

    for (let seed = 1; seed <= 20; seed += 1) remote.setRemoteKnife(hand, pick(seed));
    const after20 = finishes.finishMaterialStats().live;
    for (let seed = 21; seed <= 60; seed += 1) remote.setRemoteKnife(hand, pick(seed));
    expect(finishes.finishMaterialStats().live).toBeLessThanOrEqual(after20);
    expect(keptFreed).toBe(0);
  });

  it('a katana that failed to load is not fetched again on every snapshot', async () => {
    vi.useFakeTimers();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    loadAsync.mockRejectedValue(new Error('404'));
    const hand = new Bone();
    for (let i = 0; i < 20; i += 1) {
      expect(remote.setRemoteKatana(hand)).toBe(false);
      await vi.advanceTimersByTimeAsync(50);
    }
    expect(loadAsync).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(30_000);
    remote.setRemoteKatana(hand);
    expect(loadAsync).toHaveBeenCalledTimes(2);
  });
});
