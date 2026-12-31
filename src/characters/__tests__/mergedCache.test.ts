import { BufferGeometry } from 'three';
import { describe, expect, it } from 'vitest';
import { CharacterLibrary } from '../library';

function tracked(freed: Set<string>, key: string): () => BufferGeometry {
  return () => {
    const geometry = new BufferGeometry();
    geometry.addEventListener('dispose', () => freed.add(key));
    return geometry;
  };
}

describe('merged armor geometry cache', () => {
  it('frees the geometry of looks nobody asked for in a while', () => {
    const library = new CharacterLibrary();
    const freed = new Set<string>();
    for (let i = 0; i < 300; i += 1) library.merged(`look${i}`, tracked(freed, `look${i}`));
    expect(freed.size).toBeGreaterThan(200);
    expect(freed.has('look0')).toBe(true);
    expect(freed.has('look299')).toBe(false);
  });

  it('keeps every lod of a full room of different looks, and the ones still being asked for', () => {
    const library = new CharacterLibrary();
    const freed = new Set<string>();
    const worn = library.merged('worn', tracked(freed, 'worn'));
    for (let i = 0; i < 8 * 3; i += 1) library.merged(`room${i}`, tracked(freed, `room${i}`));
    expect(freed.size).toBe(0);
    for (let i = 0; i < 300; i += 1) {
      library.merged(`other${i}`, tracked(freed, `other${i}`));
      expect(library.merged('worn', () => new BufferGeometry())).toBe(worn);
    }
    expect(freed.has('worn')).toBe(false);
  });
});
