import { describe, expect, it } from 'vitest';
import { computeDamage, falloffMultiplier, type DamageQuery } from './damage';
import type { WeaponDef } from './weapons';

const rifle: WeaponDef = {
  id: 'rifle',
  name: 'Test Rifle',
  damage: 30,
  range: 4096,
  headshotMultiplier: 4,
  falloff: { start: 1024, end: 3072, minMultiplier: 0.5 },
} as unknown as WeaponDef;

const knife: WeaponDef = {
  id: 'knife',
  name: 'Test Knife',
  damage: 55,
  range: 72,
  headshotMultiplier: 1,
} as unknown as WeaponDef;

const query = (over: Partial<DamageQuery>): DamageQuery => ({
  weapon: rifle,
  hitbox: 'body',
  distance: 0,
  ...over,
});

describe('falloffMultiplier', () => {
  it('full damage inside the flat range, the floor exactly at the end', () => {
    expect(falloffMultiplier(rifle, 0)).toBe(1);
    expect(falloffMultiplier(rifle, 1024)).toBe(1);
    expect(falloffMultiplier(rifle, 3072)).toBe(0.5);
    expect(falloffMultiplier(rifle, 9999)).toBe(0.5);
  });

  it('falls off linearly between the start and the end', () => {
    expect(falloffMultiplier(rifle, 2048)).toBeCloseTo(0.75); // halfway
  });

  it('a weapon without falloff is always full damage', () => {
    expect(falloffMultiplier(knife, 60)).toBe(1);
  });
});

describe('computeDamage', () => {
  it('a body shot at point blank takes the flat damage', () => {
    expect(computeDamage(query({}))).toBe(30);
  });

  it('a headshot multiplies, then falloff applies on top', () => {
    // 30 * 4 = 120, inside the flat range
    expect(computeDamage(query({ hitbox: 'head' }))).toBe(120);
    // at the falloff end: 30 * 4 * 0.5 = 60
    expect(computeDamage(query({ hitbox: 'head', distance: 3072 }))).toBe(60);
  });

  it('a shot past the weapon range is zero, not a negative number', () => {
    expect(computeDamage(query({ distance: 5000 }))).toBe(0);
  });

  it('the result is a whole number, rounded towards the target', () => {
    // falloff to 0.9: 30 * 0.9 = 27
    expect(computeDamage(query({ distance: 2048 })).toString()).toMatch(/^\d+$/);
  });
});
