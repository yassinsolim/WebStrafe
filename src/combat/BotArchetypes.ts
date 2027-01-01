import { DEFAULT_BOT_PARAMS, type BotParams } from './BotController';

export type BotArchetype = 'entry' | 'anchor' | 'flanker';

/** Play styles. All of them share the staging hold, the warning shot and the AWP's fire rate. */
export const BOT_ARCHETYPES: Record<BotArchetype, BotParams> = {
  /** Entry fragger: closes in, flicks fast and loose, and chases at once. */
  entry: {
    ...DEFAULT_BOT_PARAMS,
    turnRateRadPerSec: 9,
    stopDistance: 8,
    reactionDelaySec: 0.65,
    noticeSec: 0.21,
    flickBaseSec: 0.08,
    flickPerBitSec: 0.065,
    flickError: 0.13,
    aimWanderRad: 0.009,
    strafeLegSec: 0.5,
    holdSec: 0.25,
    memorySec: 9,
  },
  /** Anchor: keeps its distance, aims calmly, and holds the corner you left by. */
  anchor: {
    ...DEFAULT_BOT_PARAMS,
    turnRateRadPerSec: 6.5,
    stopDistance: 18,
    reactionDelaySec: 0.5,
    noticeSec: 0.24,
    flickBaseSec: 0.09,
    flickPerBitSec: 0.07,
    flickError: 0.06,
    aimWanderRad: 0.006,
    strafeLegSec: 0.85,
    holdSec: 3.5,
    memorySec: 12,
  },
  /** Flanker: comes at the last place it saw you from the side. */
  flanker: {
    ...DEFAULT_BOT_PARAMS,
    turnRateRadPerSec: 8,
    stopDistance: 12,
    reactionDelaySec: 0.6,
    noticeSec: 0.225,
    flickBaseSec: 0.09,
    flickPerBitSec: 0.07,
    flickError: 0.09,
    strafeLegSec: 0.65,
    holdSec: 0.7,
    flank: 0.9,
    memorySec: 11,
  },
};

const ORDER = Object.keys(BOT_ARCHETYPES) as BotArchetype[];

/** Deals the styles out in turn, so a room with three bots has one of each. */
export function botArchetypeFor(index: number): BotArchetype {
  return ORDER[index % ORDER.length];
}
