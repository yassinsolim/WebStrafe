import { expect, it } from 'vitest';
import { computeDamage } from '../../combat/damage';
import { WEAPONS } from '../../combat/weapons';
import { firearmStats } from '../menu/menuInfo';

it.each([WEAPONS.awp, WEAPONS.deagle])('the loadout card shows the headshot damage a $id hit deals', (weapon) => {
  const shown = firearmStats(weapon).find((line) => line.label === 'Headshot')?.value;
  expect(shown).toBe(String(computeDamage({ weapon, hitbox: 'head', distance: 1 })));
});
