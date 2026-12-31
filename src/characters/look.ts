import type { PlayerModel } from '../network/types';
import {
  ARMOR_SET_INFO,
  ARMOR_SETS,
  bodyCode,
  bodyFromCode,
  EMBLEM_INFO,
  EMBLEMS,
  FINISH_INFO,
  FINISHES,
  isBodyId,
  SKIN_INFO,
  SKINS,
  type ArmorSetId,
  type BodyId,
  type ClassItemId,
  type EmblemId,
  type FinishId,
  type SkinId,
} from './catalog';

/**
 * one player's cosmetic choices. purely visual: hitboxes, movement and damage
 * never read any of this.
 */
export interface CharacterLook {
  /** a whole-body skin, or 'kit' for the piece by piece armor below */
  skin: BodyId;
  helmet: ArmorSetId;
  arms: ArmorSetId;
  chest: ArmorSetId;
  legs: ArmorSetId;
  classItem: ClassItemId;
  /** '#rrggbb' main paint */
  primary: string;
  /** '#rrggbb' second paint, cloth panels and trims */
  secondary: string;
  /** '#rrggbb' small details and the emblem */
  accent: string;
  finish: FinishId;
  emblem: EmblemId;
  /** callsign printed on the chest, 0..8 of A-Z 0-9 and '-' */
  tag: string;
  /** first-person wristwatch */
  watch: boolean;
}

export const LOOK_WIRE_VERSION = '2';
/** longest wire string we accept, a full v2 look is about 55 chars */
export const MAX_LOOK_WIRE_LENGTH = 96;
export const MAX_TAG_LENGTH = 8;

const DEFAULT_LOOKS: Record<PlayerModel, CharacterLook> = {
  // an operator per team as painted. the kit pieces only show if a player switches to the kit
  terrorist: {
    skin: 'drifter',
    helmet: 'edge',
    arms: 'edge',
    chest: 'edge',
    legs: 'edge',
    classItem: 'edge',
    ...SKIN_INFO.drifter.native,
    finish: 'satin',
    emblem: 'none',
    tag: '',
    watch: true,
  },
  counterterrorist: {
    skin: 'warden',
    helmet: 'edge',
    arms: 'edge',
    chest: 'edge',
    legs: 'edge',
    classItem: 'edge',
    ...SKIN_INFO.warden.native,
    finish: 'satin',
    emblem: 'none',
    tag: '',
    watch: true,
  },
};

/** the look anyone gets before customizing (and what bad data falls back to) */
export function defaultLook(team: PlayerModel = 'terrorist'): CharacterLook {
  return { ...DEFAULT_LOOKS[team] };
}

/**
 * the side a body is shown as: an operator's own, whatever side or knife the
 * player picked. the kit serves both and follows the player's side, like its
 * team lights. display only, the gameplay side comes from the loadout
 */
export function operatorTeam(body: BodyId, side: PlayerModel): PlayerModel {
  return body === 'kit' ? side : SKIN_INFO[body].team;
}

const HEX = /^#[0-9a-f]{6}$/;

export function isHexColor(value: unknown): value is string {
  return typeof value === 'string' && HEX.test(value.toLowerCase());
}

/** uppercase, only A-Z 0-9 and '-', spaces become '-', capped at 8 */
export function sanitizeTag(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value
    .toUpperCase()
    .replace(/\s+/g, '-')
    .replace(/[^A-Z0-9-]/g, '')
    .slice(0, MAX_TAG_LENGTH);
}

function isSet(value: unknown): value is ArmorSetId {
  return typeof value === 'string' && (ARMOR_SETS as readonly string[]).includes(value);
}

/**
 * coerces anything (stored json, a half-filled object) into a valid look,
 * field by field, so one bad value never throws away the rest
 */
export function sanitizeLook(input: unknown, fallback: CharacterLook = defaultLook()): CharacterLook {
  const src = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const skin = isBodyId(src.skin) ? src.skin : fallback.skin;
  // colours and finish picked for a body we don't have (retired, or saved before skins
  // existed) don't fit the one worn instead: it keeps its own paint
  const legacy = !isBodyId(src.skin) && skin !== 'kit';
  const color = (key: 'primary' | 'secondary' | 'accent'): string =>
    !legacy && isHexColor(src[key]) ? (src[key] as string).toLowerCase() : fallback[key];
  return {
    skin,
    helmet: isSet(src.helmet) ? src.helmet : fallback.helmet,
    arms: isSet(src.arms) ? src.arms : fallback.arms,
    chest: isSet(src.chest) ? src.chest : fallback.chest,
    legs: isSet(src.legs) ? src.legs : fallback.legs,
    classItem: src.classItem === 'none' || isSet(src.classItem) ? (src.classItem as ClassItemId) : fallback.classItem,
    primary: color('primary'),
    secondary: color('secondary'),
    accent: color('accent'),
    finish: !legacy && (FINISHES as readonly string[]).includes(src.finish as string) ? (src.finish as FinishId) : fallback.finish,
    emblem: (EMBLEMS as readonly string[]).includes(src.emblem as string) ? (src.emblem as EmblemId) : fallback.emblem,
    tag: typeof src.tag === 'string' ? sanitizeTag(src.tag) : fallback.tag,
    watch: typeof src.watch === 'boolean' ? src.watch : fallback.watch,
  };
}

export function looksEqual(a: CharacterLook, b: CharacterLook): boolean {
  return encodeLook(a) === encodeLook(b);
}

const SET_BY_CODE = new Map(ARMOR_SETS.map((id) => [ARMOR_SET_INFO[id].code, id]));
const FINISH_BY_CODE = new Map(FINISHES.map((id) => [FINISH_INFO[id].code, id]));
const EMBLEM_BY_CODE = new Map(EMBLEMS.map((id) => [EMBLEM_INFO[id].code, id]));

/**
 * compact wire form for join/presence, about 55 chars:
 *   2.<helmet>.<arms>.<chest>.<legs>.<class>.<primary>.<secondary>.<accent>.<finish>.<emblem>.<watch>.<skin>.<tag>
 * pieces, skins and emblems are two letters, colours six hex digits, finish one letter.
 */
export function encodeLook(look: CharacterLook): string {
  const set = (id: ArmorSetId) => ARMOR_SET_INFO[id].code;
  return [
    LOOK_WIRE_VERSION,
    set(look.helmet),
    set(look.arms),
    set(look.chest),
    set(look.legs),
    look.classItem === 'none' ? 'no' : set(look.classItem),
    look.primary.slice(1).toLowerCase(),
    look.secondary.slice(1).toLowerCase(),
    look.accent.slice(1).toLowerCase(),
    FINISH_INFO[look.finish].code,
    EMBLEM_INFO[look.emblem].code,
    look.watch ? '1' : '0',
    bodyCode(look.skin),
    sanitizeTag(look.tag),
  ].join('.');
}

/**
 * parses a wire look from an untrusted peer. returns null when it isn't a
 * look at all (wrong type, too long, unknown version); otherwise every field
 * that doesn't parse falls back to `fallback`, so a newer client's unknown
 * piece just shows our default piece in that slot. a peer on a body we don't
 * have (version 1 predates them) wears the fallback's in its own paint
 */
export function decodeLook(wire: unknown, fallback: CharacterLook = defaultLook()): CharacterLook | null {
  if (typeof wire !== 'string' || wire.length === 0 || wire.length > MAX_LOOK_WIRE_LENGTH) {
    return null;
  }
  const parts = wire.split('.');
  const v1 = parts[0] === '1' && parts.length >= 12;
  if (!v1 && (parts[0] !== LOOK_WIRE_VERSION || parts.length < 13)) {
    return null;
  }
  const body = v1 ? undefined : bodyFromCode(parts[12]);
  const set = (code: string | undefined, fb: ArmorSetId): ArmorSetId => SET_BY_CODE.get(code ?? '') ?? fb;
  const color = (hex: string | undefined, fb: string): string =>
    body && hex && /^[0-9a-fA-F]{6}$/.test(hex) ? `#${hex.toLowerCase()}` : fb;
  const classCode = parts[5];
  return {
    skin: body ?? fallback.skin,
    helmet: set(parts[1], fallback.helmet),
    arms: set(parts[2], fallback.arms),
    chest: set(parts[3], fallback.chest),
    legs: set(parts[4], fallback.legs),
    classItem: classCode === 'no' ? 'none' : SET_BY_CODE.get(classCode) ?? fallback.classItem,
    primary: color(parts[6], fallback.primary),
    secondary: color(parts[7], fallback.secondary),
    accent: color(parts[8], fallback.accent),
    finish: (body && FINISH_BY_CODE.get(parts[9])) ?? fallback.finish,
    emblem: EMBLEM_BY_CODE.get(parts[10]) ?? fallback.emblem,
    watch: parts[11] === '1' ? true : parts[11] === '0' ? false : fallback.watch,
    // the tag is last so a stray '.' can only ever end up in it
    tag: sanitizeTag(parts.slice(v1 ? 12 : 13).join('')),
  };
}

/** a cheap check transports run before storing a peer's look string */
export function isPlausibleLookWire(value: unknown): value is string {
  return (
    typeof value === 'string'
    && value.length > 0
    && value.length <= MAX_LOOK_WIRE_LENGTH
    && /^[0-9A-Za-z.-]+$/.test(value)
  );
}

/** mulberry32, small and deterministic */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashString(value: string): number {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

// field colours for uniform, vest and trousers or helmet; random looks pick one
const SCHEMES: ReadonlyArray<[string, string, string]> = [
  ['#4b5138', '#2f3329', '#5d543f'],
  ['#7d6846', '#5a4a33', '#3f3d39'],
  ['#33363a', '#1e2023', '#4a4d50'],
  ['#2b3a52', '#23272e', '#38414a'],
  ['#4a5563', '#2c3138', '#23272e'],
  ['#565a3c', '#8a7650', '#33322e'],
  ['#6b6e70', '#3a3d40', '#26282b'],
  ['#232528', '#5a4a33', '#2f3236'],
  ['#8c7c5c', '#4b5138', '#3b362c'],
  ['#5a4636', '#3a3630', '#7d6846'],
];

/**
 * a random but tasteful look. `seed` makes it repeatable, without one it rolls
 * fresh; `body` pins the skin
 */
export function randomLook(seed?: number | string, body?: SkinId): CharacterLook {
  const next = rng(
    seed === undefined ? Math.floor(Math.random() * 2 ** 32) : typeof seed === 'string' ? hashString(seed) : seed,
  );
  const pick = <T>(items: readonly T[]): T => items[Math.floor(next() * items.length) % items.length];
  // mostly one set with a swap or two, fully mixed looks rarely read as a character
  const base = pick(ARMOR_SETS);
  const piece = (): ArmorSetId => (next() < 0.7 ? base : pick(ARMOR_SETS));
  const [primary, secondary, accent] = pick(SCHEMES);
  const classRoll = next();
  const skin = body ?? pick(SKINS);
  // a good share keep the skin's own paint, the rest repaint it
  const paint = next() < 0.4 ? SKIN_INFO[skin].native : { primary, secondary, accent };
  return {
    skin,
    helmet: piece(),
    arms: piece(),
    chest: piece(),
    legs: piece(),
    classItem: classRoll < 0.12 ? 'none' : piece(),
    ...paint,
    // it's cloth and kevlar: gloss and metal stay a player's own choice
    finish: pick(['satin', 'satin', 'matte'] as const),
    emblem: pick(EMBLEMS),
    tag: '',
    watch: true,
  };
}

/** bots wear their team's operator, in a stable paint from their id */
export function lookForBot(id: string, team: PlayerModel): CharacterLook {
  return randomLook(`bot|${id}`, team === 'terrorist' ? 'drifter' : 'warden');
}

/**
 * the look as the `armor` part of the shared cosmetics field
 * (network/cosmetics.ts): slot -> item id, lowercase tokens, at most 16 slots.
 * colours go without the '#', the callsign lowercased; empty values are left out.
 */
export function lookToArmor(look: CharacterLook): Record<string, string> {
  const armor: Record<string, string> = {
    skin: look.skin,
    helmet: look.helmet,
    arms: look.arms,
    chest: look.chest,
    legs: look.legs,
    class: look.classItem,
    primary: look.primary.slice(1).toLowerCase(),
    secondary: look.secondary.slice(1).toLowerCase(),
    accent: look.accent.slice(1).toLowerCase(),
    finish: look.finish,
    emblem: look.emblem,
    watch: look.watch ? 'on' : 'off',
  };
  const tag = sanitizeTag(look.tag).toLowerCase();
  if (tag) armor.tag = tag;
  return armor;
}

/** reads the `armor` part back; null when there is none, bad fields fall back per field */
export function armorToLook(armor: Record<string, string> | undefined, fallback: CharacterLook = defaultLook()): CharacterLook | null {
  if (!armor || typeof armor !== 'object' || Object.keys(armor).length === 0) return null;
  const hex = (v: string | undefined) => (typeof v === 'string' && /^[0-9a-f]{6}$/i.test(v) ? `#${v.toLowerCase()}` : undefined);
  return sanitizeLook(
    {
      skin: armor.skin,
      helmet: armor.helmet,
      arms: armor.arms,
      chest: armor.chest,
      legs: armor.legs,
      classItem: armor.class,
      primary: hex(armor.primary),
      secondary: hex(armor.secondary),
      accent: hex(armor.accent),
      finish: armor.finish,
      emblem: armor.emblem,
      tag: armor.tag ?? '',
      watch: armor.watch === 'on' ? true : armor.watch === 'off' ? false : undefined,
    },
    fallback,
  );
}
