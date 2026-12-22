import { describe, expect, it } from 'vitest';
import { BoxGeometry, Group, Mesh } from 'three';
import { MapTriggers } from '../MapTriggers';
import { resolveRunGoal } from '../RunGoal';
import { resolveBotAnchor, listMetaSpawns } from '../SpawnPoints';
import { resolveSpawn } from '../SpawnResolver';
import type { MapMeta } from '../types';

function meta(extra: Record<string, unknown>): MapMeta {
  return { id: 'm', name: 'm', author: 'a', source: 's', license: 'l', ...extra } as MapMeta;
}

describe('spawns from a malformed meta', () => {
  const good = { position: [4, 5, 6], yawDeg: 90 };

  it.each([
    ['a missing position', { yawDeg: 10 }],
    ['a null coordinate', { position: [null, 1, 2] }],
    ['a null entry', null],
  ])('skips %s and uses the first usable spawn', (_name, bad) => {
    const spawn = resolveSpawn(meta({ spawns: [bad, good] }), new Group());
    expect(spawn.position.toArray()).toEqual([4, 5, 6]);
    expect(spawn.yawDeg).toBe(90);
    // the run start and the list the game takes extra spawns from agree
    expect(listMetaSpawns(meta({ spawns: [bad, good] }))[0].position.toArray()).toEqual([4, 5, 6]);
  });

  it('falls back to above the map when no spawn is usable', () => {
    const root = new Group();
    root.add(new Mesh(new BoxGeometry(10, 2, 10)));
    expect(resolveSpawn(meta({ spawns: [{}] }), root).position.toArray()).toEqual([0, 3, 0]);
  });

  it('anchors bots on the far side even when an earlier spawn is broken', () => {
    const anchor = resolveBotAnchor(meta({
      spawns: [
        { position: [0, 0, 0], side: 'a' },
        { position: [null, 0, 0], side: 'a' },
        { position: [50, 0, 0], side: 'b' },
        { position: [60, 0, 0], side: 'b' },
      ],
    }));
    expect(anchor?.position.x).toBe(50);
  });
});

describe('goal pad from a malformed meta', () => {
  it('ignores a goal without a usable center', () => {
    expect(resolveRunGoal(meta({ goalPad: { radius: 2 } }))).toBeNull();
  });

  it('keeps a goal reachable when the tolerance is not a number', () => {
    const goal = resolveRunGoal(meta({ goalPad: { center: [1, 2, 3], radius: 2, tolerance: 'x' } }));
    expect(goal?.tolerance).toBe(0.6);
  });
});

describe('triggers sharing an id', () => {
  it('fires once on entry, not every tick', () => {
    const triggers = new MapTriggers(
      [
        { id: 'cp', type: 'checkpoint', min: [0, 0, 0], max: [2, 2, 2], stage: 1 },
        { id: 'cp', type: 'checkpoint', min: [10, 0, 0], max: [12, 2, 2], stage: 2 },
      ],
      { position: [0, 0, 0], yawDeg: 0 },
    );
    const fired = [1, 1, 1, 5, 11, 11].map((x) => triggers.update({ x, y: 1, z: 1 }).events.length);
    expect(fired).toEqual([1, 0, 0, 0, 1, 0]);
  });
});
