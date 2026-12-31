import { describe, expect, it } from 'vitest';
import { stageKeyAction } from '../customizeLogic';

const press = (key: string, mods: Partial<Record<'ctrlKey' | 'metaKey' | 'altKey', boolean>> = {}) =>
  stageKeyAction({ key, ctrlKey: false, metaKey: false, altKey: false, ...mods });

describe('customize stage keys', () => {
  it('leaves browser shortcuts alone', () => {
    for (const key of ['+', '=', '-', '0']) {
      expect(press(key, { ctrlKey: true }), `ctrl ${key}`).toBeNull();
      expect(press(key, { metaKey: true }), `cmd ${key}`).toBeNull();
    }
    expect(press('ArrowLeft', { altKey: true })).toBeNull();
    expect(press('ArrowRight', { altKey: true })).toBeNull();
  });

  it('orbits, zooms and resets on plain keys', () => {
    expect(press('ArrowLeft')).toEqual({ kind: 'orbit', dx: -36, dy: 0 });
    expect(press('ArrowDown')).toEqual({ kind: 'orbit', dx: 0, dy: 36 });
    expect(press('+')).toEqual({ kind: 'zoom', factor: 1 / 1.15 });
    expect(press('_')).toEqual({ kind: 'zoom', factor: 1.15 });
    expect(press('0')).toEqual({ kind: 'reset' });
    expect(press('a')).toBeNull();
  });
});
