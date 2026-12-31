import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CombatArena } from '../src/combat/CombatArena';
import { BotManager } from './BotManager';
import { loadHeadlessMap } from './mapCollision';

// clients send the map id, so any well-formed name reaches the loader
describe('map ids that do not exist', () => {
  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  it('keeps only the latest failed loads', async () => {
    const first = loadHeadlessMap('made_up_0');
    expect(await first).toBeNull();
    expect(loadHeadlessMap('made_up_0')).toBe(first);

    for (let i = 1; i <= 40; i += 1) await loadHeadlessMap(`made_up_${i}`);
    const latest = loadHeadlessMap('made_up_40');
    expect(loadHeadlessMap('made_up_40')).toBe(latest);
    expect(loadHeadlessMap('made_up_0')).not.toBe(first);
  });

  it('forgets a failed map once nobody is on it', async () => {
    const bots = new BotManager(new CombatArena(), 1);
    const failed = (bots as unknown as { failed: Set<string> }).failed;
    bots.requestMap('nowhere');
    await vi.waitFor(() => expect(failed.size).toBe(1));

    bots.pruneEmptyMaps(new Set(['nowhere']));
    expect(failed.size).toBe(1);
    bots.pruneEmptyMaps(new Set());
    expect(failed.size).toBe(0);
  });
});
