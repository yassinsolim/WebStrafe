import { afterEach, describe, expect, it, vi } from 'vitest';
import { sanitizeLeaderboardName, LeaderboardService } from './LeaderboardService';
import type { LeaderboardEntry } from './types';

afterEach(() => vi.unstubAllGlobals());

describe('sanitizeLeaderboardName', () => {
  it('trims, collapses whitespace, strips control characters, caps at 24', () => {
    expect(sanitizeLeaderboardName('  str   afer  ')).toBe('str afer');
    expect(sanitizeLeaderboardName('a\tb\nc')).toBe('a b c');
    expect(sanitizeLeaderboardName('no<script>')).toBe('noscript');
    expect(sanitizeLeaderboardName('émoji🚫')).toBe('moji');
    const long = sanitizeLeaderboardName('0123456789012345678901234567890');
    expect(long).toHaveLength(24);
  });

  it('keeps the characters a name is allowed to have', () => {
    expect(sanitizeLeaderboardName('Kz-Player_01.2')).toBe('Kz-Player_01.2');
  });
});

describe('LeaderboardService HTTP path', () => {
  it('submits with a session token and hands back the entries', async () => {
    const entries: LeaderboardEntry[] = [
      { id: '1', mapId: 'surf_utopia', name: 'str', timeMs: 12345, model: 'terrorist', createdAt: '2027-01-01' },
    ];
    const calls: Array<{ url: string; body?: string }> = [];
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL, init?: { body?: string }) => {
      const url = input.toString();
      calls.push({ url, body: init?.body });
      if (url.includes('/session/start')) {
        return new Response(JSON.stringify({ sessionToken: 'tok-1' }), { status: 200 });
      }
      return new Response(JSON.stringify({ entries }), { status: 200 });
    }));
    const service = new LeaderboardService();
    const result = await service.submitRun('surf_utopia', 'str', 12345, 'terrorist');
    expect(result).toEqual(entries);
    const submit = calls.find((c) => c.url.includes('/api/leaderboard'));
    expect(submit?.body).toContain('"sessionToken":"tok-1"');
    expect(submit?.body).toContain('"timeMs":12345');
  });

  it('a failed session start surfaces the server message', async () => {
    vi.stubGlobal('fetch', vi.fn(async () =>
      new Response(JSON.stringify({ error: 'already running' }), { status: 409 }),
    ));
    const service = new LeaderboardService();
    await expect(
      service.submitRun('surf_utopia', 'str', 12345, 'terrorist'),
    ).rejects.toThrow('already running');
  });

  it('a failed submit includes the status line', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
      const url = input.toString();
      if (url.includes('/session/start')) {
        return new Response(JSON.stringify({ sessionToken: 'tok' }), { status: 200 });
      }
      return new Response(JSON.stringify({ error: 'stale token' }), { status: 403 });
    }));
    const service = new LeaderboardService();
    await expect(
      service.submitRun('surf_utopia', 'str', 12345, 'terrorist'),
    ).rejects.toThrow('403');
  });

  it('the fetch path tolerates a payload without entries', async () => {
    vi.stubGlobal('fetch', vi.fn(async () =>
      new Response(JSON.stringify({}), { status: 200 }),
    ));
    const service = new LeaderboardService();
    await expect(service.fetchLeaderboard('surf_utopia')).resolves.toEqual([]);
  });
});
