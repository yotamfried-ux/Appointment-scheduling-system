#!/usr/bin/env bash
# Growth drill: seed ~800k appointments into the LOCAL database and check that the hot owner/customer queries stay fast, as the signed-in owner (row level security on).
# Usage: scripts/drills/scale.sh [budget_ms]   (default budget 100 ms per query; a normal run is 2-20 ms)
# Needs its own local database: scripts/db/local-postgres.sh <admin url> tori_test_scale (building it again removes the data). Exit 1 when a query is over budget (usually a missing index or a per-row policy).
set -euo pipefail
BUDGET="${1:-100}"
DB_URL="${DB_URL:-postgres://postgres@127.0.0.1:5432/tori_test_scale}"
case "$DB_URL" in *@127.0.0.1:*|*@localhost:*) ;; *) echo "refusing: DB_URL must be a loopback PostgreSQL" >&2; exit 2 ;; esac
HERE="$(cd "$(dirname "$0")" && pwd)"
psql "$DB_URL" -Atc "select 1" >/dev/null || { echo "local database is not running (scripts/db/local-postgres.sh)"; exit 2; }
if [ "$(psql "$DB_URL" -Atc "select count(*) from public.businesses where slug like 'scale-%'")" = "0" ]; then
  echo "seeding (about a minute)..."
  psql "$DB_URL" -v ON_ERROR_STOP=1 -q < "$HERE/scale-seed.sql" >/dev/null
fi
OWNER='{"sub":"00000000-0000-4000-a001-000000000007","role":"authenticated"}'
BIZ='00000000-0000-4000-a002-000000000007'
fail=0
run() { # name, role, sql
  local out ms
  out=$(psql "$DB_URL" -At <<SQL
select set_config('app.current_jwt', '$OWNER', false), set_config('app.current_user_id', '00000000-0000-4000-a001-000000000007', false);
set role $2;
explain (analyze, summary on) $3;
SQL
)
  ms=$(echo "$out" | grep -o "Execution Time: [0-9.]*" | grep -o "[0-9.]*$" | tail -1)
  printf "%-44s %8s ms" "$1" "$ms"
  if awk "BEGIN{exit !($ms > $BUDGET)}"; then echo "   OVER BUDGET ($BUDGET)"; fail=1; else echo; fi
}
run "agenda: one day"                         tori_app      "select id, status, starts_at from public.appointments where business_id = '$BIZ' and starts_at >= date_trunc('day', now()) - interval '10 days' and starts_at < date_trunc('day', now()) - interval '9 days' order by starts_at limit 300"
run "customers list, first page"              tori_app      "select * from public.owner_customers('$BIZ', null, 'last_visit', 25, 0)"
run "customers search"                        tori_app      "select * from public.owner_customers('$BIZ', 'לקוח 12', 'last_visit', 25, 0)"
run "customers sorted by visits"              tori_app      "select * from public.owner_customers('$BIZ', null, 'visits', 25, 0)"
run "report, 30 days"                         tori_app      "select public.owner_report('$BIZ', (current_date - 30)::date, current_date::date)"
run "report, 140 days"                        tori_app      "select public.owner_report('$BIZ', (current_date - 140)::date, current_date::date)"
run "one customer's appointments"             tori_app      "select id, status, starts_at from public.appointments where business_id = '$BIZ' and customer_id = '00000000-0000-4000-a005-000000007010' order by starts_at desc limit 50"
run "busy times for the public page (30 d)"   tori_service  "select * from public.public_busy('$BIZ', now() - interval '1 day', now() + interval '31 days')"
run "pending messages picker"                 tori_service  "select id from public.notification_log where status in ('queued','failed','sending') and next_attempt_at <= now() limit 50"
[ "$fail" = 0 ] && echo "OK: every query is within ${BUDGET} ms at $(psql "$DB_URL" -Atc "select count(*) from public.appointments") appointments" || { echo "FAILED"; exit 1; }
