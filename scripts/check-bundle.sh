#!/usr/bin/env bash
# SEC-04: no secret key may ever reach the browser. Scans the client bundle produced by `next build`.
# Negative control: `scripts/check-bundle.sh --self-test` plants a fake key and expects a failure.
set -euo pipefail
DIR="${1:-.next/static}"
if [[ "${1:-}" == "--self-test" ]]; then
  tmp="$(mktemp -d)"; echo 'const k="postgres://tori_app:PLANTED@db/tori_db";' > "$tmp/x.js"
  if "$0" "$tmp" >/dev/null 2>&1; then echo "self-test FAILED: planted secret not detected"; exit 1; fi
  echo "self-test ok: planted secret detected"; exit 0
fi
if grep -rIlE 'postgres(ql)?://[^"]*:[^"]*@|-----BEGIN [A-Z ]*PRIVATE KEY|"private_key"|whsec_[A-Za-z0-9+/]{16}|\bre_[A-Za-z0-9]{8,}_[A-Za-z0-9]{16,}' "$DIR"; then
  echo "FAIL: secret material found in the client bundle"; exit 1
fi
# Canary: the real values the build machine knows (whatever they look like) must not appear in the bundle either.
for name in DATABASE_URL CLOUD_SQL_DATABASE_URL SERVICE_DATABASE_URL BOOKING_TOKEN_SECRET PAYMENTS_ENCRYPTION_KEY NOTIFICATIONS_PEPPER CRON_SECRET RESEND_API_KEY RESEND_WEBHOOK_SECRET; do
  value="${!name:-}"
  if [[ ${#value} -ge 12 ]] && grep -rIlF -- "$value" "$DIR"; then echo "FAIL: the value of $name is in the client bundle"; exit 1; fi
done
echo "ok: no secret material in $DIR"
