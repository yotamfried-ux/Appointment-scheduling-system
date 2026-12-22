# Scheduled jobs and background workers

Jobs:
- `outbox` (every 5 min) — transactional email delivery and retry
- `reminders` (every 15 min) — customer appointment reminders
- `waitlist` (every 5 min) — waitlist slot matching and automatic offer dispatch
- `payments` (every 5 min) — unanswered payments checked at the provider, unpaid deposit holds released, automatic payment requests, monthly renewals of our own subscriptions
- `maintenance` (daily 03:20 UTC) — data retention cleanup, stale hold release, daily rollups
- `monitor` (every 15 min) — end-to-end production liveness, DB readiness, cron SLA, and alerting

All jobs are idempotent and safe to run twice or in parallel (rows are claimed with `SKIP LOCKED`; `job_runs` records each run with atomic CAS).

**How you notice an issue:**
- The automated monitor detects an incident and delivers a critical alert email to the platform operator via Resend.
- `/api/jobs/monitor` returns 503 and specifies failing components (`database`, `cron`, `app:memory`).
- `/api/jobs/health` returns 503 and names the stale job.

## 1. Inspecting job status in PostgreSQL
```sql
select job_name, max(started_at) last_start, max(finished_at) filter (where status='succeeded') last_ok,
       count(*) filter (where status='failed' and started_at > now()-interval '1 day') failed_24h
from job_runs group by 1;

select job_name, started_at, error from job_runs where status='failed' order by started_at desc limit 10;
```

## 2. Google Cloud Scheduler
Vercel is retired; `vercel.json` is history. Each job is one Cloud Scheduler HTTP job in `tori-appointments-d2r` that sends `Authorization: Bearer $CRON_SECRET`.
**Whether these exist today was NOT verified** (no cloud credentials in the session that wrote this). Check first: `gcloud scheduler jobs list --project tori-appointments-d2r --location us-central1`.
```bash
URL=https://tori-appointments-staging-22krbig4zq-uc.a.run.app
SECRET=$(gcloud secrets versions access latest --secret CRON_SECRET --project tori-appointments-d2r)
while read -r name schedule; do
  gcloud scheduler jobs create http "tori-$name" --project tori-appointments-d2r --location us-central1 \
    --schedule "$schedule" --time-zone Etc/UTC --uri "$URL/api/jobs/$name" --http-method POST \
    --headers "Authorization=Bearer $SECRET" --attempt-deadline 90s
done <<'JOBS'
outbox */5 * * * *
reminders */15 * * * *
waitlist */5 * * * *
payments */5 * * * *
maintenance 20 3 * * *
monitor */15 * * * *
JOBS
```

## 3. Manual Job Invocation (CLI / Ops)
To manually trigger a background job:
```bash
curl -X POST -H "Authorization: Bearer $CRON_SECRET" https://turim.d2ryf.com/api/jobs/<job-name>
```

To query the monitoring status with least-privilege token (read-only):
```bash
curl -H "Authorization: Bearer $MONITOR_SECRET" https://turim.d2ryf.com/api/jobs/monitor
```

## 4. Troubleshooting
- **401 Unauthorized:** The bearer secret does not match `CRON_SECRET` or `MONITOR_SECRET` of the Cloud Run service.
- **403 Forbidden:** A request using `MONITOR_SECRET` attempted to run a simulation (`x-monitor-simulate`) or force retry. Simulations require `CRON_SECRET`.
- **Row stuck in running:** If a worker crashes during execution, the lease expires automatically after 60 seconds (for monitor) or 5 minutes (for outbox). The next invocation claims the work cleanly.
