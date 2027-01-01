import { Bone, Group } from 'three';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as RemoteFirearm from './remoteFirearm';

const loadGlb = vi.hoisted(() => vi.fn<(url: string) => Promise<{ scene: Group }>>());
vi.mock('../assets/gltfLoader', () => ({ loadGlb }));

// re-imported fresh every test: the module keeps its template/loading caches at
// module scope, so vi.resetModules() is the only way to get a clean instance
let remote: typeof RemoteFirearm;
const sampleScene = () => {
  const g = new Group();
  g.name = 'template';
  return g;
};

beforeEach(async () => {
  vi.resetModules();
  loadGlb.mockReset();
  remote = await import('./remoteFirearm');
});

describe('remoteFirearm template cache', () => {
  it('caches the glb load across preloads', async () => {
    loadGlb.mockResolvedValue({ scene: sampleScene() });
    await remote.preloadRemoteFirearms();
    await remote.preloadRemoteFirearms(); // second call must hit the caches
    expect(loadGlb).toHaveBeenCalledTimes(2); // awp + deagle, exactly once
    expect(loadGlb.mock.calls.map((c) => c[0])).toEqual(['/characters/weapons/awp.glb', '/characters/weapons/deagle.glb']);
  });

  it('swallows a failed load and refetches that weapon on the next preload', async () => {
    // the module catches load errors itself (the next player asks again), so
    // this resolves rather than rejecting
    loadGlb.mockRejectedValueOnce(new Error('boom')).mockResolvedValue({ scene: sampleScene() });
    await remote.preloadRemoteFirearms(); // awp failed, deagle loaded
    expect(loadGlb).toHaveBeenCalledTimes(2);
    await remote.preloadRemoteFirearms(); // deagle is cached, awp is fetched again
    expect(loadGlb).toHaveBeenCalledTimes(3);
    expect(loadGlb.mock.calls.filter((c) => c[0] === '/characters/weapons/awp.glb')).toHaveLength(2);
    expect([...remote.loadedRemoteFirearms()]).toHaveLength(2);
  });
});

describe('setRemoteFirearm', () => {
  it('returns null and starts the load when the template is not ready', async () => {
    let resolve!: (scene: { scene: Group }) => void;
    const promise = new Promise<{ scene: Group }>((r) => { resolve = r; });
    loadGlb.mockReturnValueOnce(promise);
    const hand = new Bone();
    expect(remote.setRemoteFirearm(hand, 'awp')).toBeNull();
    expect(loadGlb).toHaveBeenCalledWith('/characters/weapons/awp.glb');
    resolve({ scene: sampleScene() });
    await vi.waitFor(() => expect(remote.setRemoteFirearm(new Bone(), 'awp')).not.toBeNull());
  });

  it('attaches a renamed clone to the hand bone and replaces the previous model', async () => {
    const template = sampleScene();
    loadGlb.mockResolvedValue({ scene: template });
    await remote.preloadRemoteFirearms();
    const hand = new Bone();
    const first = remote.setRemoteFirearm(hand, 'deagle');
    expect(first!.name).toBe('RemoteKnifeModel');
    expect(hand.children).toContain(first!);
    // the handed-out model is a clone, never the shared template itself
    expect(first).not.toBe(template);
    const second = remote.setRemoteFirearm(hand, 'awp');
    expect(hand.children.filter((c) => c.name === 'RemoteKnifeModel')).toHaveLength(1);
    expect(hand.children).toContain(second!);
    expect(second!.name).toBe('RemoteKnifeModel');
  });

  it('still starts a load for a weapon id missing from the url table and succeeds once it resolves', async () => {
    // URLS has no entry for this id, so the loader is called with undefined;
    // the module tolerates that: returns null while loading, attaches after
    loadGlb.mockResolvedValue({ scene: sampleScene() });
    const hand = new Bone();
    expect(remote.setRemoteFirearm(hand, 'katana' as never)).toBeNull();
    // the module keeps the pending load in its `loading` map, so awaiting the
    // same promise the next draw gets is deterministic — no wall-clock wait
    await vi.waitFor(() => expect(remoted()).not.toBeNull());
    function remoted() {
      return remote.setRemoteFirearm(new Bone(), 'katana' as never);
    }
    expect(loadGlb).toHaveBeenCalledTimes(1);
  });
});

describe('loadedRemoteFirearms', () => {
  it('yields only the templates that finished loading', async () => {
    expect([...remote.loadedRemoteFirearms()]).toHaveLength(0);
    loadGlb.mockResolvedValue({ scene: sampleScene() });
    await remote.preloadRemoteFirearms();
    expect([...remote.loadedRemoteFirearms()]).toHaveLength(2);
  });
});
