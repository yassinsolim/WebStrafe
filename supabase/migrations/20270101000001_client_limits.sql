-- webstrafe: whose request it is for the rate limits, and limits on the old board.
-- run after 20260927000001_surf_runs_and_kills.sql. safe to re-run.

-- the client's network as supabase's edge sets it: its ipv4 address or ipv6 /64
-- (one client usually holds a whole /64). x-forwarded-for keeps what the client
-- sent as its first entry, so it's not used.
create or replace function public.webstrafe_client_bucket()
returns text
language plpgsql
stable
set search_path = public
as $$
declare
  v_headers json := coalesce(nullif(current_setting('request.headers', true), ''), '{}')::json;
  v_ip text := coalesce(
    nullif(trim(v_headers ->> 'sb-forwarded-for'), ''),
    nullif(trim(v_headers ->> 'cf-connecting-ip'), '')
  );
begin
  begin
    v_ip := host(network(set_masklen(v_ip::inet, case when family(v_ip::inet) = 6 then 64 else 32 end)));
  exception when others then
    v_ip := null;
  end;
  return md5('webstrafe:' || coalesce(v_ip, 'unknown'));
end;
$$;

-- the old board (supabase/schema.sql) takes rows straight from the client: as
-- many per client as ranked runs, and 300 per 10 minutes from everyone. the sql
-- editor sends no request headers and is not counted.
create or replace function public.webstrafe_limit_old_board()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if nullif(current_setting('request.headers', true), '') is null then
    return new;
  end if;
  if not webstrafe_rate_ok('old_board', webstrafe_client_bucket(), 12, interval '10 minutes')
     or not webstrafe_rate_ok('old_board_all', 'all', 300, interval '10 minutes') then
    raise exception 'rate limited' using errcode = '53400';
  end if;
  return new;
end;
$$;

drop trigger if exists webstrafe_limit_old_board on public.webstrafe_leaderboard;
create trigger webstrafe_limit_old_board
  before insert on public.webstrafe_leaderboard
  for each row execute function public.webstrafe_limit_old_board();

revoke all on function public.webstrafe_client_bucket() from public, anon, authenticated;
revoke all on function public.webstrafe_limit_old_board() from public, anon, authenticated;
