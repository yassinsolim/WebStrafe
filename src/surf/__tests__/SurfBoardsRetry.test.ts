import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { SurfBoards } from '../SurfBoards';

const client = { rpc: async () => ({ data: 'tok', error: null }) } as unknown as SupabaseClient;

describe('SurfBoards when the client cannot be created', () => {
  it('tries again on the next call instead of staying offline for the session', async () => {
    const make = vi.fn<() => Promise<SupabaseClient | null>>().mockResolvedValueOnce(null).mockResolvedValue(client);
    const boards = new SurfBoards(make);
    expect(await boards.startRun('surf_x')).toBeNull();
    expect(await boards.startRun('surf_x')).toBe('tok');
    expect(await boards.startRun('surf_x')).toBe('tok');
    expect(make).toHaveBeenCalledTimes(2);
  });

  it('degrades to null when creating the client throws', async () => {
    const make = vi.fn<() => Promise<SupabaseClient | null>>().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(client);
    const boards = new SurfBoards(make);
    expect(await boards.startRun('surf_x')).toBeNull();
    expect(await boards.startRun('surf_x')).toBe('tok');
  });

  it('shares one client between parallel calls', async () => {
    const make = vi.fn(async () => client);
    const boards = new SurfBoards(make);
    await Promise.all([boards.startRun('a'), boards.startRun('b')]);
    expect(make).toHaveBeenCalledTimes(1);
  });
});
