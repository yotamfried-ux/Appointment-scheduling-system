# Evidence — stage 19: off Supabase and Vercel, release to Google Cloud (2026-12-22)

Revision `b0050836406f2663afe7aa2ffc77f2101456e037`. Later commits change documentation only.

| Check | Result | Notes |
|---|---|---|
| GitHub Actions, `ci.yml` | **PASS** | 8 of 8 jobs: lint, types, unit, build; database; browser on phone and desktop |
| Unit (local) | **PASS** | 775 passed, 1 skipped, on `e665253`; tests of units unchanged since |
| Database (local, PostgreSQL 16) | **PASS** | 51 passed. The migration runner starts from a database as the live one was: refuses an unknown one, plans without changing, applies once, leaves nothing after a failure, stops on an edited file |
| Older browser suite (local) | **PASS** | 637 passed, 4 skipped of 641 |
| Release image | **PASS** | built with a mirror of the pinned base image; `releaseSha` in `/api/health`; 10 live checks and the booking journey passed against it; Trivy: no fixable critical vulnerability |
| Drill: database frozen | **PASS** | 503 with a clear answer, nothing hangs, recovery after 1 s |
| Drill: logical backup and restore | **PASS** | 40 tables equal, rules and policies intact |
| Drill: 800,000 appointments | **PASS** | slowest query 10 ms (before the fix: 340 ms, FAIL) |
| Workflow syntax (`actionlint`) | **PASS** | |
| Setup script | **PARTIAL** | ran against a recording stand-in for `gcloud`; no secret in its output |
| `deploy.yml` against Google Cloud | **PASS** (2026-12-23, `24db71b`) | [run 51279737045](https://github.com/yotamfried-ux/Appointment-scheduling-system/actions/runs/51279737045), attempt 3: 10 live checks before traffic, 12 after |
| Live address, before a release | **PARTIAL** | the OLD version answers: alive, database connected, closed where it must be. `/api/jobs/payments` is missing there, as expected. The sign-in check could not finish: this environment blocks `apis.google.com` |
| Booking on the live address | **NOT TESTED** | no demo business exists there |
| Security drills 04, 05, 07, 08 | **NOT TESTED** | need a real sign-in server |

Negative controls: without the deadline the frozen database hangs a request for over 12 s; without sending, the "send again" tests fail; without `20261222030000` the two policy tests fail for the expected reason.
