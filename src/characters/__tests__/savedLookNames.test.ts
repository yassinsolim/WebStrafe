import { describe, expect, it } from 'vitest';
import { defaultLook } from '../look';
import { MAX_SAVED_LOOKS, saveNamedLook } from '../lookStore';

function memoryStore(): Pick<Storage, 'getItem' | 'setItem'> {
  const data = new Map<string, string>();
  return { getItem: (key) => data.get(key) ?? null, setItem: (key, value) => void data.set(key, value) };
}

describe('saved look names', () => {
  it('a name in another case replaces that look instead of dropping the oldest', () => {
    const store = memoryStore();
    for (let i = 0; i < MAX_SAVED_LOOKS - 1; i += 1) saveNamedLook(`Look ${i}`, defaultLook(), store);
    saveNamedLook('Ronin', defaultLook(), store);
    const saved = saveNamedLook('ronin', { ...defaultLook(), primary: '#123456' }, store);
    expect(saved.map((entry) => entry.name)).toEqual(['Look 0', 'Look 1', 'Look 2', 'Look 3', 'Look 4', 'ronin']);
    expect(saved.at(-1)?.look.primary).toBe('#123456');
  });
});
