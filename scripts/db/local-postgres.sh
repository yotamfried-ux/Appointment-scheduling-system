#!/usr/bin/env bash
# Builds a throw-away PostgreSQL database shaped like Cloud SQL `tori_db`: every migration in order, the Firebase identity
# table behind the auth.users view, and the two unprivileged login roles (tori_app, tori_service) under forced RLS.
# Usage: scripts/db/local-postgres.sh <admin-connection-url> [database-name]
# LOCAL / CI ONLY. It refuses anything that is not a loopback host, and it drops the named database first.
set -euo pipefail
ADMIN_URL="${1:?admin connection url (postgres://postgres@127.0.0.1:5432/postgres)}"
DB="${2:-tori_test}"
HOST=$(node -e 'console.log(new URL(process.argv[1]).hostname)' "$ADMIN_URL")
case "$HOST" in 127.0.0.1|localhost|::1) ;; *) echo "refusing: $HOST is not a loopback host" >&2; exit 2 ;; esac
[[ "$DB" =~ ^tori_(test|dev)[a-z0-9_]*$ ]] || { echo "refusing: database name must start with tori_test or tori_dev" >&2; exit 2; }
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
URL=$(node -e 'const u=new URL(process.argv[1]);u.pathname="/"+process.argv[2];console.log(u.href)' "$ADMIN_URL" "$DB")

psql "$ADMIN_URL" -qv ON_ERROR_STOP=1 -c "drop database if exists $DB with (force)" -c "create database $DB"
psql "$URL" -qv ON_ERROR_STOP=1 <<'SQL'
do $$ declare r text; begin
  foreach r in array array['anon','authenticated','service_role'] loop
    if not exists (select 1 from pg_roles where rolname = r) then execute format('create role %I nologin', r); end if;
  end loop;
  foreach r in array array['tori_app','tori_service'] loop
    if not exists (select 1 from pg_roles where rolname = r) then execute format('create role %I login password %L', r, 'local-only'); end if;
  end loop;
end $$;
grant authenticated to tori_app; -- on Cloud SQL the app role holds the original `authenticated` grants
create schema auth; create schema extensions;
-- identity table: same definition as migration 20261217000000 (which then finds it in place)
create table public.app_users (
  id uuid primary key default gen_random_uuid(), tenant_id text not null, firebase_uid varchar(128) not null, email text,
  email_confirmed_at timestamptz, raw_user_meta_data jsonb not null default '{}', raw_app_meta_data jsonb not null default '{}',
  aud text not null default 'authenticated', role text not null default 'authenticated',
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  constraint app_users_tenant_firebase_uid_key unique (tenant_id, firebase_uid));
create view auth.users as select id, email, email_confirmed_at, created_at, updated_at, raw_user_meta_data, raw_app_meta_data, aud, role, tenant_id, firebase_uid from public.app_users;
create table auth.mfa_factors (id uuid primary key default gen_random_uuid(), user_id uuid, status text);
create table auth.sessions (id uuid primary key default gen_random_uuid(), user_id uuid);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('app.current_user_id', true), '')::uuid $$;
create function auth.jwt() returns jsonb language sql stable as $$ select nullif(current_setting('app.current_jwt', true), '')::jsonb $$;
SQL
for f in "$ROOT"/db/migrations/*.sql; do
  [[ -z "${MIGRATE_UNTIL:-}" || ! "$(basename "$f")" > "$MIGRATE_UNTIL" ]] || continue # tests of scripts/db/migrate-live.sh start from an older database
  sed 's/references auth\.users/references public.app_users/g' "$f" | psql "$URL" -qv ON_ERROR_STOP=1 --single-transaction -f - >/dev/null 2>/tmp/tori-migration.err || { echo "FAILED: $(basename "$f")" >&2; grep -v NOTICE /tmp/tori-migration.err >&2; exit 1; }
done
echo "ready: $DB ($(ls "$ROOT"/db/migrations/*.sql | wc -l) migrations)"
