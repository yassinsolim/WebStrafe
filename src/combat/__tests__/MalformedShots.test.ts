import { describe, expect, it } from 'vitest';
import { CombatArena } from '../CombatArena';

type Vec3 = [number, number, number];

/** a shooter at the origin facing a victim straight ahead, both past spawn protection */
function duel(distance: number, weapon: 'deagle' | 'knife'): CombatArena {
  const arena = new CombatArena();
  arena.addPlayer('shooter', 'map', weapon);
  arena.addPlayer('victim', 'map', weapon);
  arena.setPosition('shooter', [0, 0, 0], 'map', 10_000);
  arena.setPosition('victim', [0, 0, -distance], 'map', 10_000);
  return arena;
}

const EYE: Vec3 = [0, 1.6, 0];
const FORWARD: Vec3 = [0, 0, -1];
// a peer's broadcast is json, so a "number" can be anything
const JUNK = 'x' as unknown as number;

const MALFORMED: Array<[string, Vec3, Vec3]> = [
  ['non-numeric origin', [JUNK, 1.6, 0], FORWARD],
  ['NaN origin', [0, NaN, 0], FORWARD],
  ['infinite origin', [0, 1.6, Infinity], FORWARD],
  ['non-numeric direction', EYE, [0, JUNK, -1]],
  ['NaN direction', EYE, [NaN, 0, -1]],
  ['infinite direction', EYE, [0, 0, -Infinity]],
];

describe('shots with malformed vectors', () => {
  it('control: the same shot and swing with real numbers hit', () => {
    expect(duel(10, 'deagle').handleFire('shooter', EYE, FORWARD, 10_000).hit?.targetId).toBe('victim');
    expect(duel(1, 'knife').handleMelee('shooter', 'primary', EYE, FORWARD, 10_000).hit?.targetId).toBe('victim');
  });

  it.each(MALFORMED)('a gun shot with a %s is spent but never hits', (_name, origin, dir) => {
    const arena = duel(10, 'deagle');
    const outcome = arena.handleFire('shooter', origin, dir, 10_000);
    expect(outcome.fired).toBe(true);
    expect(outcome.hit).toBeUndefined();
    expect(arena.getHealth('victim')).toBe(100);
  });

  it.each(MALFORMED)('a knife swing with a %s is spent but never hits', (_name, origin, dir) => {
    const arena = duel(1, 'knife');
    const outcome = arena.handleMelee('shooter', 'primary', origin, dir, 10_000);
    expect(outcome.fired).toBe(true);
    expect(outcome.hit).toBeUndefined();
    expect(arena.getHealth('victim')).toBe(100);
  });
});
