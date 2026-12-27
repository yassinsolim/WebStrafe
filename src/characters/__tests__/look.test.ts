import { describe, expect, it } from 'vitest';
import { ARMOR_SETS, BODIES, EMBLEMS, FINISHES, SKIN_INFO, SKINS, slotOptions } from '../catalog';
import {
  decodeLook,
  defaultLook,
  encodeLook,
  isPlausibleLookWire,
  lookForBot,
  MAX_LOOK_WIRE_LENGTH,
  operatorTeam,
  randomLook,
  sanitizeLook,
  sanitizeTag,
  type CharacterLook,
} from '../look';
import { BUILTIN_PRESETS } from '../presets';

const full: CharacterLook = {
  skin: 'warden',
  helmet: 'quill',
  arms: 'anvil',
  chest: 'vector',
  legs: 'strafe',
  classItem: 'none',
  primary: '#123abc',
  secondary: '#ffeedd',
  accent: '#00ff7f',
  finish: 'worn',
  emblem: 'reticle',
  tag: 'YS-07',
  watch: false,
};

describe('operator side', () => {
  it('labels an operator with its own side, whatever side the loadout knife picked', () => {
    for (const side of ['terrorist', 'counterterrorist'] as const) {
      expect(operatorTeam('warden', side)).toBe('counterterrorist');
      expect(operatorTeam('drifter', side)).toBe('terrorist');
      // the armor serves both sides
      expect(operatorTeam('kit', side)).toBe(side);
      expect(operatorTeam(defaultLook(side).skin, side)).toBe(side);
    }
  });
});

describe('look wire codec', () => {
  it('round trips every field', () => {
    const wire = encodeLook(full);
    expect(wire).toBe('2.qu.an.ve.st.no.123abc.ffeedd.00ff7f.w.rt.0.wd.YS-07');
    expect(decodeLook(wire)).toEqual(full);
  });

  it('round trips every body, piece, finish and emblem', () => {
    for (const skin of BODIES) {
      for (const set of ARMOR_SETS) {
        for (const finish of FINISHES) {
          for (const emblem of EMBLEMS) {
            const look = { ...full, skin, helmet: set, chest: set, classItem: set, finish, emblem };
            expect(decodeLook(encodeLook(look))).toEqual(look);
          }
        }
      }
    }
  });

  it('puts peers on a body we do not have on the team operator in its own paint', () => {
    const fallback = defaultLook('counterterrorist');
    const { primary, secondary, accent, finish } = fallback;
    // version 1 has no body, `rn` is a retired one
    for (const wire of ['1.qu.an.ve.st.no.123abc.ffeedd.00ff7f.w.rt.0.YS-07', '2.qu.an.ve.st.no.123abc.ffeedd.00ff7f.w.rt.0.rn.YS-07']) {
      expect(decodeLook(wire, fallback)).toEqual({ ...full, skin: 'warden', primary, secondary, accent, finish });
    }
  });

  it('stays compact and within the accepted length', () => {
    const wire = encodeLook({ ...full, tag: 'ABCDEFGH' });
    expect(wire.length).toBeLessThanOrEqual(59);
    expect(wire.length).toBeLessThan(MAX_LOOK_WIRE_LENGTH);
    expect(isPlausibleLookWire(wire)).toBe(true);
  });

  it('rejects things that are not a look at all', () => {
    for (const bad of [undefined, null, 42, {}, [], '', 'hello', '3.st.st.st.st.st.aaaaaa.bbbbbb.cccccc.s.cv.1.rn.X', '2.st.st.st.st.st.aaaaaa.bbbbbb.cccccc.s.cv.1', 'x'.repeat(200)]) {
      expect(decodeLook(bad)).toBeNull();
    }
  });

  it('falls back per field on garbage from a peer', () => {
    const fallback = defaultLook('counterterrorist');
    const look = decodeLook('2.zz.an.??.st.q9.nothex.ffeedd.12345.k.xx.7.wd.<script>', fallback)!;
    expect(look.skin).toBe(fallback.skin);
    expect(look.helmet).toBe(fallback.helmet);
    expect(look.arms).toBe('anvil');
    expect(look.chest).toBe(fallback.chest);
    expect(look.classItem).toBe(fallback.classItem);
    expect(look.primary).toBe(fallback.primary);
    expect(look.secondary).toBe('#ffeedd');
    expect(look.accent).toBe(fallback.accent);
    expect(look.finish).toBe(fallback.finish);
    expect(look.emblem).toBe(fallback.emblem);
    expect(look.watch).toBe(fallback.watch);
    expect(look.tag).toBe('SCRIPT');
  });

  it('flags implausible strings before they are stored', () => {
    expect(isPlausibleLookWire('1.st.st.st.st.st.aaaaaa.bbbbbb.cccccc.s.cv.1.')).toBe(true);
    expect(isPlausibleLookWire('1.st <img>')).toBe(false);
    expect(isPlausibleLookWire(12)).toBe(false);
    expect(isPlausibleLookWire('a'.repeat(MAX_LOOK_WIRE_LENGTH + 1))).toBe(false);
  });
});

describe('sanitizing', () => {
  it('cleans tags', () => {
    expect(sanitizeTag('ys 07')).toBe('YS-07');
    expect(sanitizeTag('a.b/c!d😀efghijk')).toBe('ABCDEFGH');
    expect(sanitizeTag(5)).toBe('');
  });

  it('keeps valid fields and replaces broken ones', () => {
    const look = sanitizeLook({ skin: 'warden', helmet: 'anvil', primary: '#ABCDEF', finish: 'shiny', tag: 'hi there' }, defaultLook());
    expect(look.skin).toBe('warden');
    expect(look.helmet).toBe('anvil');
    expect(look.primary).toBe('#abcdef');
    expect(look.finish).toBe(defaultLook().finish);
    expect(look.tag).toBe('HI-THERE');
    expect(sanitizeLook('nonsense')).toEqual(defaultLook());
  });

  it.each([undefined, 'sentinel'])('puts looks saved on a body we do not have (%s) on the team operator in its own paint', (skin) => {
    const old = { skin, helmet: 'anvil', arms: 'quill', primary: '#121316', secondary: '#3a3f47', accent: '#b3122e', finish: 'gloss', tag: 'YS', watch: false };
    const look = sanitizeLook(old, defaultLook('counterterrorist'));
    expect(look.skin).toBe('warden');
    expect([look.primary, look.secondary, look.accent]).toEqual(Object.values(SKIN_INFO.warden.native));
    expect(look.finish).toBe('satin');
    // the rest of what they picked stays
    expect(look.helmet).toBe('anvil');
    expect(look.arms).toBe('quill');
    expect(look.tag).toBe('YS');
    expect(look.watch).toBe(false);
  });

  it('team defaults differ so an untouched look still reads as its side', () => {
    expect(defaultLook('terrorist').skin).not.toBe(defaultLook('counterterrorist').skin);
    expect(defaultLook('terrorist').primary).not.toBe(defaultLook('counterterrorist').primary);
  });
});

describe('random looks', () => {
  it('are valid and repeatable with a seed', () => {
    for (let i = 0; i < 200; i += 1) {
      const look = randomLook(i);
      expect(sanitizeLook(look)).toEqual(look);
      expect(randomLook(i)).toEqual(look);
    }
    expect(lookForBot('bot:1', 'terrorist')).toEqual(lookForBot('bot:1', 'terrorist'));
    for (const team of ['terrorist', 'counterterrorist'] as const) {
      const bots = Array.from({ length: 8 }, (_, i) => lookForBot(`bot:${i}`, team));
      expect(new Set(bots.map(encodeLook)).size).toBeGreaterThan(4);
      for (const bot of bots) expect(bot.skin).toBe(defaultLook(team).skin);
    }
  });

  it('covers every option eventually', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 400; i += 1) {
      const look = randomLook(i * 7919);
      seen.add(`s:${look.skin}`);
      seen.add(`h:${look.helmet}`);
      seen.add(`k:${look.classItem}`);
      seen.add(`f:${look.finish}`);
      seen.add(`own:${look.primary === SKIN_INFO[look.skin as (typeof SKINS)[number]].native.primary}`);
    }
    for (const skin of SKINS) expect(seen.has(`s:${skin}`)).toBe(true);
    for (const option of slotOptions('classItem')) expect(seen.has(`k:${option}`)).toBe(true);
    for (const set of ARMOR_SETS) expect(seen.has(`h:${set}`)).toBe(true);
    // cloth and kevlar: no gloss, metal, worn or camo rolls
    expect([...seen].filter((s) => s.startsWith('f:')).sort()).toEqual(['f:matte', 'f:satin']);
    expect(seen.has('own:true') && seen.has('own:false')).toBe(true);
  });
});

describe('presets', () => {
  it('are all valid looks with unique ids', () => {
    const ids = new Set<string>();
    for (const preset of BUILTIN_PRESETS) {
      expect(sanitizeLook(preset.look)).toEqual(preset.look);
      ids.add(preset.id);
    }
    expect(ids.size).toBe(BUILTIN_PRESETS.length);
    expect(BUILTIN_PRESETS.length).toBeGreaterThanOrEqual(6);
  });
});
