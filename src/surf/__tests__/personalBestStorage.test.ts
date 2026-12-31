import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadPersonalBest, savePersonalBestIfFaster } from '../personalBests';

afterEach(() => vi.unstubAllGlobals());

describe('personal bests with broken storage', () => {
  it('plays without a pb when reading storage fails', () => {
    // firefox throws NS_ERROR_FILE_CORRUPTED from getItem when the profile's storage is damaged
    const fail = (): never => {
      throw new Error('storage is corrupted');
    };
    vi.stubGlobal('localStorage', { getItem: fail, setItem: fail });
    expect(loadPersonalBest('surf_x')).toBeNull();
    expect(savePersonalBestIfFaster('surf_x', { ticks: 100, splits: [], ghost: null, at: 0, ranked: true })).toBe(false);
  });
});
