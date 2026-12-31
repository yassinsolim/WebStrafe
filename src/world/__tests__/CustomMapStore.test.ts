import { afterEach, describe, expect, it, vi } from 'vitest';

const openDB = vi.hoisted(() => vi.fn());
vi.mock('idb', () => ({ openDB }));

import { deleteCustomMap, listCustomMaps } from '../CustomMapStore';

afterEach(() => {
  vi.restoreAllMocks();
  openDB.mockReset();
});

describe('CustomMapStore', () => {
  it('lists no maps when the browser blocks IndexedDB, startup waits for the list', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    openDB.mockRejectedValue(new DOMException('blocked', 'SecurityError'));
    await expect(listCustomMaps()).resolves.toEqual([]);
    expect(warn).toHaveBeenCalledOnce();
  });

  it('closes its connection, also when the request fails', async () => {
    const close = vi.fn();
    openDB.mockResolvedValue({
      close,
      getAll: async () => [{ id: 'mine' }],
      delete: async () => { throw new Error('aborted'); },
    });
    await expect(listCustomMaps()).resolves.toEqual([{ id: 'mine' }]);
    expect(close).toHaveBeenCalledTimes(1);
    await expect(deleteCustomMap('mine')).rejects.toThrow('aborted');
    expect(close).toHaveBeenCalledTimes(2);
  });
});
