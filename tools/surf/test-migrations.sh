#!/usr/bin/env bash
# applies supabase/schema.sql and every migration to a throwaway local postgres
# (docker) with supabase-like anon/authenticated roles, then runs the sql tests.
# with --e2e it also starts postgrest and drives the real SurfBoards client.
# with --serve it leaves postgrest up behind a /rest/v1 proxy on 127.0.0.1:54331
# for a local qa build (prints the VITE_SURF_BOARDS_* values), ctrl-c to stop.
set -euo pipefail

cd "$(dirname "$0")/../.."
e2e=0
serve=0
[[ "${1:-}" == "--e2e" ]] && e2e=1
[[ "${1:-}" == "--serve" ]] && e2e=1 && serve=1
tag="webstrafe-sqltest-$$"
jwt_secret="webstrafe-local-test-secret-0123456789abcdef"
cleanup() {
  docker rm -f "$tag-pg" "$tag-rest" >/dev/null 2>&1 || true
  docker network rm "$tag" >/dev/null 2>&1 || true
}
trap cleanup EXIT
docker network create "$tag" >/dev/null
docker run -d --rm --name "$tag-pg" --network "$tag" --network-alias pg -e POSTGRES_PASSWORD=test postgres:16-alpine >/dev/null

# polls a command for up to 30 s
wait_for() {
  local what="$1"
  shift
  for _ in $(seq 1 60); do
    if "$@" >/dev/null 2>&1; then return; fi
    sleep 0.5
  done
  echo "$what did not come up in 30 s" >&2
  exit 1
}
# over tcp: the image's init server listens on the unix socket only, and restarts
wait_for postgres docker exec "$tag-pg" pg_isready -h 127.0.0.1 -U postgres

psql() { docker exec -i "$tag-pg" psql -v ON_ERROR_STOP=1 -q -U postgres "$@"; }

psql <<'SQL'
create role anon nologin;
create role authenticated nologin;
create role authenticator login noinherit password 'test';
grant anon, authenticated to authenticator;
grant usage on schema public to anon, authenticated;
-- supabase grants these by default, rls is what actually guards the tables
alter default privileges in schema public grant all on tables to anon, authenticated;
alter default privileges in schema public grant execute on functions to anon, authenticated;
SQL

psql < supabase/schema.sql
for f in supabase/migrations/*.sql; do
  echo "applying $f"
  psql < "$f"
  # migrations must be safe to run twice
  psql < "$f"
done
psql < supabase/tests/surf_runs.test.sql

if [[ $e2e -eq 1 ]]; then
  psql -c "insert into public.webstrafe_map_rules (map_id, stages, min_time_ms, min_stage_ms) values ('e2e_map', '{2}', 1000, '{500,500}');"
  docker run -d --rm --name "$tag-rest" --network "$tag" -p 127.0.0.1:54330:3000 \
    -e PGRST_DB_URI="postgres://authenticator:test@pg:5432/postgres" \
    -e PGRST_DB_SCHEMAS=public -e PGRST_DB_ANON_ROLE=anon \
    -e PGRST_JWT_SECRET="$jwt_secret" postgrest/postgrest:v12.2.3 >/dev/null
  wait_for postgrest curl -sf http://127.0.0.1:54330/
  if [[ $serve -eq 1 ]]; then
    BOARDS_URL=http://127.0.0.1:54330 BOARDS_JWT_SECRET="$jwt_secret" npx tsx tools/surf/boards-e2e.ts --serve
  else
    BOARDS_URL=http://127.0.0.1:54330 BOARDS_JWT_SECRET="$jwt_secret" npx tsx tools/surf/boards-e2e.ts
  fi
fi
