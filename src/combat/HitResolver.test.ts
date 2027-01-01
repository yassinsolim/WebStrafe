import { describe, it, expect } from 'vitest';
import { Vector3 } from 'three';
import { capsuleSegment, resolveHit, type TargetCapsule } from './HitResolver';

// capsule helpers: a standing player is 1.8 m tall with a 0.33 m radius
const player = (id: string, x = 0, y = 0, z = -5): TargetCapsule => ({
  id,
  feet: new Vector3(x, y, z),
  height: 1.8,
  radius: 0.33,
});

const hitFrom = (origin: Vector3, dir: Vector3, targets: TargetCapsule[], maxRange = 100, raycastWall?: Parameters<typeof resolveHit>[4]) =>
  resolveHit(origin, dir, maxRange, targets, raycastWall);

describe('capsuleSegment', () => {
  it('the core ends at the feet and the top, inset by the radius', () => {
    const a = new Vector3();
    const b = new Vector3();
    const inset = capsuleSegment(player('p'), a, b);
    expect(inset).toBeCloseTo(0.33);
    expect(a.y).toBeCloseTo(0.33);
    expect(b.y).toBeCloseTo(1.47); // 1.8 - 0.33
  });

  it('a capsule too short for its radius never inverts the segment', () => {
    const a = new Vector3();
    const b = new Vector3();
    capsuleSegment({ id: 'p', feet: new Vector3(), height: 0.3, radius: 0.33 }, a, b);
    expect(a.y).toBeCloseTo(0.15);
    expect(b.y).toBeCloseTo(0.15);
  });
});

describe('resolveHit', () => {
  it('a shot straight at a chest lands on the body at the surface distance', () => {
    const hit = hitFrom(new Vector3(0, 1, 0), new Vector3(0, 0, -1), [player('bot')]);
    expect(hit).not.toBeNull();
    expect(hit?.targetId).toBe('bot');
    expect(hit?.hitbox).toBe('body');
    expect(hit?.distance).toBeCloseTo(5 - 0.33); // near surface of the capsule
  });

  it('a shot at the crown of the head reads as head, not body', () => {
    const bot = player('bot', 0, 0, -5);
    // aim through the head band: its centre sits at about 1.64 m up
    const hit = hitFrom(new Vector3(0, 1.64, 0), new Vector3(0, 0, -1), [bot]);
    expect(hit?.hitbox).toBe('head');
  });

  it('the nearest of two players takes the hit', () => {
    const near = player('near', 0, 0, -3);
    const far = player('far', 0, 0, -9);
    const hit = hitFrom(new Vector3(0, 1, 0), new Vector3(0, 0, -1), [far, near]);
    expect(hit?.targetId).toBe('near');
  });

  it('a shot that misses the capsule side is nothing', () => {
    const bot = player('bot', 3, 0, -5);
    expect(hitFrom(new Vector3(0, 1, 0), new Vector3(0, 0, -1), [bot])).toBeNull();
  });

  it('a wall closer than the player blocks the shot', () => {
    const bot = player('bot');
    const wall = (): number => 2;
    expect(hitFrom(new Vector3(0, 1, 0), new Vector3(0, 0, -1), [bot], 100, wall)).toBeNull();
    // a wall behind the player does not
    const behind = (): number => 8;
    const hit = hitFrom(new Vector3(0, 1, 0), new Vector3(0, 0, -1), [bot], 100, behind);
    expect(hit?.targetId).toBe('bot');
  });

  it('a shot past the max range does not count', () => {
    const far = player('bot', 0, 0, -60);
    expect(hitFrom(new Vector3(0, 1, 0), new Vector3(0, 0, -1), [far], 10)).toBeNull();
  });
});
