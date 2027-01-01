import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { SupabaseLeaderboard } from './SupabaseLeaderboard';

/** a chainable select builder that reports the query it was asked to run */
function fakeClient(rows: Record<string, unknown>[], error: string | null = null) {
  const query = {
    select: vi.fn(() => query),
    eq: vi.fn(() => query),
    order: vi.fn(() => query),
    limit: vi.fn(async () => ({ data: error ? undefined : rows, error: error && { message: error } })),
    insert: vi.fn(async () => ({ error: error && { message: error } })),
  };
  return { from: vi.fn(() => query), query };
}

const ROW = {
  id: 'row1',
  map_id: 'surf_x',
  name: 'player',
  time_ms: 12345.6,
  model: 'counterterrorist',
  created_at: '2027-01-01T00:00:00Z',
};

describe('SupabaseLeaderboard.fetch', () => {
  it('queries the table ordered by ascending time and maps rows to entries', async () => {
    const client = fakeClient([ROW]);
    const board = new SupabaseLeaderboard(client as unknown as SupabaseClient, 'lb');
    const entries = await board.fetch('surf_x');
    expect(client.from).toHaveBeenCalledWith('lb');
    expect(client.query.select).toHaveBeenCalledWith('id, map_id, name, time_ms, model, created_at');
    expect(client.query.eq).toHaveBeenCalledWith('map_id', 'surf_x');
    expect(client.query.order).toHaveBeenCalledWith('time_ms', { ascending: true });
    expect(client.query.limit).toHaveBeenCalledWith(50);
    expect(entries).toEqual([{ id: 'row1', mapId: 'surf_x', name: 'player', timeMs: 12345.6, model: 'counterterrorist', createdAt: ROW.created_at }]);
  });

  it('returns an empty list instead of throwing on supabase errors', async () => {
    const client = fakeClient([], 'relation "lb" does not exist');
    const board = new SupabaseLeaderboard(client as unknown as SupabaseClient, 'lb');
    await expect(board.fetch('m')).resolves.toEqual([]);
  });

  it('falls back to the terrorist model for anything but counterterrorist', async () => {
    const client = fakeClient([{ ...ROW, model: 'nonsense' }, { ...ROW, model: 'terrorist' }]);
    const board = new SupabaseLeaderboard(client as unknown as SupabaseClient, 'lb');
    const entries = await board.fetch('m');
    expect(entries.map((e) => e.model)).toEqual(['terrorist', 'terrorist']);
  });
});

describe('SupabaseLeaderboard.submit', () => {
  it('rounds the submitted time and refetches the board', async () => {
    const client = fakeClient([{ ...ROW, time_ms: 12345.6 }]);
    client.query.insert.mockResolvedValue({ error: null });
    const board = new SupabaseLeaderboard(client as unknown as SupabaseClient, 'lb');
    const entries = await board.submit('surf_x', 'player', 12345.6, 'terrorist');
    expect(client.query.insert).toHaveBeenCalledWith({
      map_id: 'surf_x', name: 'player', time_ms: 12346, model: 'terrorist',
    });
    expect(entries).toHaveLength(1);
  });

  it('surfaces the supabase error message on a rejected insert', async () => {
    const client = fakeClient([], 'row-level security blocked');
    const board = new SupabaseLeaderboard(client as unknown as SupabaseClient, 'lb');
    await expect(board.submit('m', 'p', 1, 'terrorist')).rejects.toThrow('row-level security blocked');
  });
});
