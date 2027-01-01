import { describe, it, expect } from 'vitest';
import { Vector3 } from 'three';
import { findBackstabOpportunity, BACKSTAB_READY_SURFACE_RANGE, type BackstabOpportunityQuery, type BackstabTarget } from './BackstabOpportunity';
import { PLAYER_CAPSULE_RADIUS } from './CombatArena';
import { getWeapon } from './weapons';

// attacker at the origin looking down -z, target straight ahead facing away
const base = (over: Record<string, unknown> = {}): BackstabOpportunityQuery => ({
  attackerFeet: new Vector3(0, 0, 0),
  attackerForward: new Vector3(0, 0, -1),
  targets: [
    { id: 'bot', position: [0, 0, -2], yaw: 0, alive: true },
  ],
  ...over,
} as BackstabOpportunityQuery);

describe('findBackstabOpportunity', () => {
  it('a target facing away within reach and height is a backstab', () => {
    expect(findBackstabOpportunity(base())?.id).toBe('bot');
  });

  it('a target looking back at the attacker is not a backstab', () => {
    const chance = findBackstabOpportunity(base({ targets: [{ id: 'bot', position: [0, 0, -2], yaw: Math.PI, alive: true }] }));
    expect(chance).toBeNull();
  });

  it('a target beyond the knife reach is out, even facing away', () => {
    const far = 3 + BACKSTAB_READY_SURFACE_RANGE;
    expect(
      findBackstabOpportunity(base({ targets: [{ id: 'bot', position: [0, 0, -far], yaw: 0, alive: true }] })),
    ).toBeNull();
  });

  it('a target on a different level (ledges, ramps) is out', () => {
    expect(
      findBackstabOpportunity(base({ targets: [{ id: 'bot', position: [0, 2, -2], yaw: 0, alive: true }] })),
    ).toBeNull();
  });

  it('the 0.6 aim cone keeps a half-turned target out of the prompt', () => {
    // target stands to the right; the attacker aims at it but 60 degrees off
    const chance = findBackstabOpportunity(
      base({
        targets: [{ id: 'bot', position: [0.5, 0, -2], yaw: 0, alive: true }],
        attackerForward: new Vector3(Math.sin(Math.atan2(0.5, 2)), 0, -Math.cos(Math.atan2(0.5, 2))),
      }),
    );
    expect(chance?.id).toBe('bot');
  });

  it('a wall between the attacker and the target kills the prompt', () => {
    const chance = findBackstabOpportunity(
      base({ hasLineOfSight: (target: BackstabTarget) => target.id !== 'bot' }),
    );
    expect(chance).toBeNull();
  });

  it('a target that already died is skipped, and the closest of two wins', () => {
    const chance = findBackstabOpportunity(
      base({
        targets: [
          { id: 'dead', position: [0, 0, -1.5], yaw: 0, alive: false },
          { id: 'close', position: [0, 0, -2], yaw: 0, alive: true },
          { id: 'far', position: [0, 0, -4], yaw: 0, alive: true },
        ],
      }),
    );
    expect(chance?.id).toBe('close');
  });

  it('the ready range is the knife range plus the capsule radius of margin', () => {
    expect(BACKSTAB_READY_SURFACE_RANGE).toBeCloseTo(getWeapon('knife').range + 0.35);
    expect(PLAYER_CAPSULE_RADIUS).toBeCloseTo(0.34);
  });
});
