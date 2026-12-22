# Secrets: rotation, isolation, and leak response

Rule: a secret lives in the hosting environment, one set per environment (Preview never shares Production's). `npm run check:env` (with production values) refuses placeholders, test switches, and missing secrets before a deploy. **Order matters: add the new, deploy, switch the provider, remove the old.**

| Secret | Role & Scope | How to rotate | Side effects |
|---|---|---|---|
| `SERVICE_DATABASE_URL`, `CLOUD_SQL_DATABASE_URL`, `TORI_DB_ADMIN_URL` | Database addresses with passwords: the service role, the application role, and the table owner (used only by releases) | `alter role … password …` in Cloud SQL, new version in Secret Manager, new Cloud Run revision | Requests fail between the two steps: do them together |
| `CRON_SECRET` | Execution-level secret for all 5 background jobs (`/api/jobs/*`) and simulation drills | new version in Secret Manager, new Cloud Run revision | the header of every Cloud Scheduler job must be updated (`jobs.md`) |
| `MONITOR_SECRET` | Least-privilege read-only monitoring secret for `/api/jobs/monitor` and `/api/jobs/health` | new version in Secret Manager, new Cloud Run revision | External uptime monitors must update their Bearer token |
| `BOOKING_TOKEN_SECRET` | HMAC signature key for customer self-service links (`/booking/[token]`) | set new value, move old one to `BOOKING_TOKEN_SECRET_PREVIOUS`, redeploy; remove `_PREVIOUS` after 7 days | Links already emailed keep working until `_PREVIOUS` is removed |
| `RESEND_API_KEY` | Transactional email delivery API key | generate a new sending-only key in Resend dashboard, new version in Secret Manager, new Cloud Run revision, revoke old key in Resend | Outbox transactional queue retries cover any transient gap |
| `RESEND_WEBHOOK_SECRET` | Webhook signature verification (`whsec_...`) | rotate in Resend webhooks settings, new version in Secret Manager, new Cloud Run revision | Bounces during the gap can be reconciled from Resend logs |
| `NOTIFICATIONS_PEPPER` | HMAC pepper for anonymized suppression hashing | **avoid rotation**: changing it forgets all bounced address hashes | Only rotate after confirmed leak; expect bounced addresses to be retried |

---

## Leak Response Procedure

1. **Immediate containment:** Rotate the compromised secret immediately following the table above.
2. **Access audit:** Inspect Cloud Logging, the `audit_log` table, and Resend logs for suspicious activity during the leak window.
3. **Escalation:** If a database address was leaked, assume database read exposure. Follow [`docs/runbooks/incident.md`](incident.md) and notify counsel and affected businesses.
