import { Vector3 } from 'three';
import type { CollisionWorld } from '../world/CollisionWorld';
import type { WeaponId } from './weapons';

export const BOT_FORWARD_DISTANCE = 11.5;
export const BOT_LATERAL_SPACING = 3.5;
/** what every bot carries: the arenas arm them with it and their snapshot rows say so */
export const BOT_WEAPON: WeaponId = 'awp';
/** a bot's awp does 63 to the body and 95 to the head: no bot ever kills with one shot */
export const BOT_DAMAGE_SCALE = 0.55;

/**
 * Stages bots on the player's initial forward lane rather than on top of the
 * spawn. Both dedicated and elected-host authorities use this exact candidate.
 */
export function computeBotSpawnCandidate(
  playerSpawn: Vector3,
  playerYawDeg: number,
  index: number,
  count: number,
): Vector3 {
  const yaw = (playerYawDeg * Math.PI) / 180;
  const forward = new Vector3(-Math.sin(yaw), 0, -Math.cos(yaw));
  const right = new Vector3(Math.cos(yaw), 0, -Math.sin(yaw));
  const lateral = (index - (Math.max(1, count) - 1) / 2) * BOT_LATERAL_SPACING;
  return playerSpawn
    .clone()
    .addScaledVector(forward, BOT_FORWARD_DISTANCE + (index % 2) * 2)
    .addScaledVector(right, lateral);
}

/** how far around a candidate with nothing below it to look for ground, enough for the end of an 8 bot row */
const GROUND_SEARCH_STEP = 1.5;
const GROUND_SEARCH_RINGS = 10;
const GROUND_SEARCH_DIRECTIONS = 8;
/** ground has to reach this far around a moved seat, a little over the player hull */
const FOOTING_RADIUS = 0.5;

/**
 * Seats a bot candidate on the nearest authored surface below it. Exact BVH
 * raycasting avoids long capsule sweeps skipping thin floors. A candidate past
 * the edge of the map's floor moves to the closest ground around it, otherwise
 * the bot would fall and respawn over the same void forever.
 */
export function groundBotSpawn(
  world: Pick<CollisionWorld, 'raycastGeometry'>,
  candidate: Vector3,
): Vector3 {
  const direct = seatBelow(world, candidate);
  if (direct) return direct;
  let best = candidate.clone();
  let bestCost = Infinity;
  for (let ring = 1; ring <= GROUND_SEARCH_RINGS; ring += 1) {
    const radius = ring * GROUND_SEARCH_STEP;
    if (radius >= bestCost) break;
    for (let i = 0; i < GROUND_SEARCH_DIRECTIONS; i += 1) {
      const angle = (i / GROUND_SEARCH_DIRECTIONS) * Math.PI * 2;
      const position = candidate.clone().add(new Vector3(Math.cos(angle) * radius, 0, Math.sin(angle) * radius));
      const seat = seatBelow(world, position);
      if (!seat || !hasFooting(world, seat)) continue;
      // height counts too, level ground beats a closer pillar top or deep ledge
      const cost = radius + Math.abs(seat.y - candidate.y);
      if (cost < bestCost) {
        best = seat;
        bestCost = cost;
      }
    }
  }
  return best;
}

/** false on the rim of a floor, where the hull would slip off or sit in a wall */
function hasFooting(world: Pick<CollisionWorld, 'raycastGeometry'>, seat: Vector3): boolean {
  return [[1, 0], [-1, 0], [0, 1], [0, -1]].every(([x, z]) => {
    const side = seatBelow(world, seat.clone().add(new Vector3(x * FOOTING_RADIUS, 0, z * FOOTING_RADIUS)));
    return side !== null && Math.abs(side.y - seat.y) <= FOOTING_RADIUS;
  });
}

function seatBelow(world: Pick<CollisionWorld, 'raycastGeometry'>, position: Vector3): Vector3 | null {
  const ground = world.raycastGeometry(
    position.clone().add(new Vector3(0, 12, 0)),
    new Vector3(0, -1, 0),
    64,
  );
  return ground ? ground.point.clone().add(new Vector3(0, 0.08, 0)) : null;
}
