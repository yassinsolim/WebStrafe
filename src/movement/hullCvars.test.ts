import { describe, it, expect } from 'vitest';
import { hullHeight, eyeHeight, clampDuck, STAND_HEIGHT, CROUCH_HEIGHT, STAND_EYE_HEIGHT, CROUCH_EYE_HEIGHT } from './hull';
import { defaultCvars, mapCvarRules, cloneCvars } from './cvars';

describe('player hull', () => {
  it('converts the cs2 hull from source units to metres', () => {
    expect(STAND_HEIGHT).toBeCloseTo(72 * 0.0254, 6);
    expect(CROUCH_HEIGHT).toBeCloseTo(54 * 0.0254, 6);
    expect(STAND_EYE_HEIGHT).toBeCloseTo(64 * 0.0254, 6);
    expect(CROUCH_EYE_HEIGHT).toBeCloseTo(46 * 0.0254, 6);
  });

  it('the hull and eye heights interpolate with the duck amount', () => {
    expect(hullHeight(0)).toBeCloseTo(STAND_HEIGHT, 6);
    expect(hullHeight(1)).toBeCloseTo(CROUCH_HEIGHT, 6);
    expect(hullHeight(0.5)).toBeCloseTo((STAND_HEIGHT + CROUCH_HEIGHT) / 2, 6);
    expect(eyeHeight(0)).toBeCloseTo(STAND_EYE_HEIGHT, 6);
    expect(eyeHeight(1)).toBeCloseTo(CROUCH_EYE_HEIGHT, 6);
  });

  it('anything malformed reads as standing, duck numbers are clamped', () => {
    expect(clampDuck(undefined)).toBe(0);
    expect(clampDuck(null)).toBe(0);
    expect(clampDuck('half')).toBe(0);
    expect(clampDuck(NaN)).toBe(0);
    expect(clampDuck(-1)).toBe(0);
    expect(clampDuck(2)).toBe(1);
  });
});

describe('map cvar rules', () => {
  it('every cvar has a rule, including this one', () => {
    for (const key of Object.keys(defaultCvars)) {
      expect(mapCvarRules[key as keyof typeof mapCvarRules], key).toBeTruthy();
    }
  });

  it('the defaults satisfy their own rules', () => {
    for (const [key, value] of Object.entries(defaultCvars)) {
      const rule = mapCvarRules[key as keyof typeof mapCvarRules];
      if (rule.kind === 'number') {
        expect(value as number, key).toBeGreaterThanOrEqual(rule.min);
        expect(value as number, key).toBeLessThanOrEqual(rule.max);
      } else {
        expect(typeof value, key).toBe('boolean');
      }
    }
  });

  it('clone leaves the original untouched when the copy changes', () => {
    const copy = cloneCvars(defaultCvars);
    copy.sv_gravity += 1;
    expect(defaultCvars.sv_gravity).not.toBe(copy.sv_gravity);
  });
});
