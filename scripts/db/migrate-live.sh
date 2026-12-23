#!/usr/bin/env bash
# Applies the migrations the LIVE database does not have yet. Forward only: it never drops, resets or seeds anything, and running it again does nothing.
#   DB_URL=postgres://... scripts/db/migrate-live.sh plan     prints the files still to apply, one per line (changes nothing)
#   DB_URL=postgres://... scripts/db/migrate-live.sh apply    applies them, each file and its ledger row in ONE transaction
# Adapted from OR-system scripts/db/migrate-live.sh. Added here: plan mode, checksums, evidence before the first baseline, one transaction for file + ledger row.
set -euo pipefail
: "${DB_URL:?DB_URL is required (the role that owns the tables of tori_db)}"
MODE="${1:?plan or apply}"
[[ "$MODE" == plan || "$MODE" == apply ]] || { echo "unknown mode: $MODE" >&2; exit 2; }
DIR="${MIGRATIONS_DIR:-$(cd "$(dirname "$0")/../.." && pwd)/db/migrations}"
q() { psql -X -qAt -v ON_ERROR_STOP=1 "$DB_URL" -c "$1"; }
sum() { sha256sum "$1" | cut -d' ' -f1; }

# The database was filled before this ledger existed. A file counts as already applied only when something it created is really there.
# Everything up to LAST_BEFORE_LEDGER is one block, proven by objects from its beginning, its middle and its last file.
LAST_BEFORE_LEDGER=20261217000000_firebase_auth_and_rls.sql
BLOCK_PROOF=(public.businesses public.appointments public.notification_log public.subscriptions public.waitlist_entries public.app_users)
declare -A LATER_PROOF=(
  [20261222000000_merchant_payments.sql]="to_regclass('public.payment_connections')"
  [20261222010000_subscription_charges.sql]="to_regclass('public.billing_charges')"
  [20261222020000_report_payments.sql]="(select max(oid::text) from pg_proc where proname = 'owner_payment_report')"
  [20261222030000_rls_once_per_query_again.sql]="(select max(oid::text) from pg_policy where polname = 'customers_select' and pg_get_expr(polqual, polrelid) like '%my_business_ids%')"
)

shopt -s nullglob
files=("$DIR"/*.sql)
[ ${#files[@]} -gt 0 ] || { echo "no migrations in $DIR" >&2; exit 2; }
for f in "${files[@]}"; do [[ "$(basename "$f")" =~ ^[0-9]{14}_[a-z0-9_]+\.sql$ ]] || { echo "refusing: unexpected file name $(basename "$f")" >&2; exit 2; }; done

ledger="$(q "select to_regclass('private.schema_migrations') is not null")"
declare -A done_sum=()
if [ "$ledger" = t ]; then
  while IFS='|' read -r name hash; do [ -z "$name" ] || done_sum[$name]="$hash"; done < <(q "select filename, sha256 from private.schema_migrations")
else
  for t in "${BLOCK_PROOF[@]}"; do
    [ "$(q "select to_regclass('$t') is not null")" = t ] || { echo "refusing: $t is missing, so this is not the database we know; nothing was changed" >&2; exit 3; }
  done
  [ "$(q "select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'services' and column_name = 'locations'")" = 1 ] || { echo "refusing: services.locations (20261059000000) is missing, so the database is older than we think; nothing was changed" >&2; exit 3; }
  rows=""
  for f in "${files[@]}"; do
    b="$(basename "$f")"
    if [[ ! "$b" > "$LAST_BEFORE_LEDGER" ]] || { [ -n "${LATER_PROOF[$b]:-}" ] && [ "$(q "select ${LATER_PROOF[$b]} is not null")" = t ]; }; then
      done_sum[$b]="$(sum "$f")"
      rows+="${rows:+,}('$b','${done_sum[$b]}',true)"
    fi
  done
  echo "first run: ${#done_sum[@]} migrations are already in the database" >&2
  if [ "$MODE" = apply ]; then
    psql -X -q -v ON_ERROR_STOP=1 --single-transaction "$DB_URL" <<SQL
create table private.schema_migrations (filename text primary key, sha256 text not null, baseline boolean not null default false, applied_at timestamptz not null default now());
alter table private.schema_migrations enable row level security;
revoke all on private.schema_migrations from public;
insert into private.schema_migrations (filename, sha256, baseline) values $rows;
SQL
  fi
fi

for f in "${files[@]}"; do
  b="$(basename "$f")"; s="$(sum "$f")"
  if [ -n "${done_sum[$b]:-}" ]; then
    [ "${done_sum[$b]}" = "$s" ] || { echo "refusing: $b was changed after it was applied; write a new migration instead" >&2; exit 4; }
    continue
  fi
  if [ "$MODE" = plan ]; then echo "$b"; continue; fi
  echo "applying $b"
  psql -X -q -v ON_ERROR_STOP=1 --single-transaction "$DB_URL" -c "set local lock_timeout = '10s'" -f "$f" -c "insert into private.schema_migrations (filename, sha256) values ('$b', '$s')"
done
[ "$MODE" = plan ] || echo "migrations are up to date"
