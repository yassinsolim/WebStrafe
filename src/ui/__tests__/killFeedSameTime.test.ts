import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { KillFeed } from '../../combat/KillFeed';
import { CombatHud } from '../CombatHud';
import { StubElement, stubDocument } from './stubElement';

const kill = (victim: string) => ({ killer: 'Nova', victim, weaponId: 'awp', headshot: false });

describe('kill feed with kills on the same timestamp', () => {
  let parent: StubElement;
  let hud: CombatHud;
  const lines = () => parent.find((el) => el.className === 'combat-killfeed-line');
  const victims = () => lines().map((line) => line.children.at(-1)?.textContent);

  beforeEach(() => {
    vi.stubGlobal('document', stubDocument);
    parent = new StubElement('div');
    hud = new CombatHud(parent as unknown as HTMLElement);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('drops the oldest line when a later kill pushes it out', () => {
    const feed = new KillFeed(6000, 3);
    for (const victim of ['a', 'b', 'c']) feed.add(kill(victim), 1000);
    hud.renderKillFeed(feed, 1000);
    const kept = lines()[1];

    feed.add(kill('d'), 1400);
    hud.renderKillFeed(feed, 1400);

    expect(victims()).toEqual(['b', 'c', 'd']);
    // still the same element, so its entry animation doesn't replay
    expect(lines()[0]).toBe(kept);
  });

  it('notices a full feed changing within one timestamp', () => {
    const feed = new KillFeed(6000, 3);
    for (const victim of ['a', 'b', 'c']) feed.add(kill(victim), 1000);
    hud.renderKillFeed(feed, 1000);
    feed.add(kill('d'), 1000);
    hud.renderKillFeed(feed, 1000);

    expect(victims()).toEqual(['b', 'c', 'd']);
  });
});
