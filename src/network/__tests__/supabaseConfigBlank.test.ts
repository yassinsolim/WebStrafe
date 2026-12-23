import { afterEach, expect, it } from 'vitest';
import { loadSupabaseConfig, resetSupabaseConfigCache } from '../supabaseConfig';

afterEach(() => resetSupabaseConfigCache());

const DEFAULTS = { leaderboardTable: 'webstrafe_leaderboard', lobbyChannelPrefix: 'webstrafe_room_v1' };

it('blank optional env vars mean the defaults', async () => {
  const config = await loadSupabaseConfig(fetch, {
    VITE_SUPABASE_URL: 'https://env.supabase.co',
    VITE_SUPABASE_KEY: 'k',
    VITE_SUPABASE_LEADERBOARD_TABLE: '',
    VITE_SUPABASE_LOBBY_PREFIX: '',
  });
  expect(config).toMatchObject(DEFAULTS);
});

it('blank optional fields in the config file mean the defaults', async () => {
  const body = { supabaseUrl: 'https://x.supabase.co', supabaseKey: 'k', leaderboardTable: '', lobbyChannelPrefix: '' };
  const fetchFile = (async () => new Response(JSON.stringify(body))) as typeof fetch;
  expect(await loadSupabaseConfig(fetchFile, {})).toMatchObject(DEFAULTS);
});
