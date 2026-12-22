# Release and rollback

A merge to `main` releases itself: `.github/workflows/deploy.yml` (adapted from OR-system). Production is the Cloud Run service `tori-appointments-staging` in `tori-appointments-d2r`, database `tori_db` on `d2r-management:us-central1:d2r-shared-pg`.

## 1. What a release does
1. **preflight** – is this the newest commit of `main`, is it already live, does the service have every setting listed in `docs/infrastructure/manifest.json` (names only) and no test switch.
2. **checks** – `ci.yml`: lint, types, unit, build, database tests on a real PostgreSQL, browser tests on phone and desktop.
3. **image** – built once (`docker/Dockerfile`), addressed by digest, scanned for critical vulnerabilities.
4. **release** – `scripts/db/migrate-live.sh plan`; when something is missing: a Cloud SQL backup, then each file in its own transaction together with its row in `private.schema_migrations`. Then a revision **without traffic**, live checks on its private address (`tests/cloud`), traffic, and the same checks on the public address plus the sign-in page.

If a step fails before the traffic step, visitors stay on the previous revision. If only the last check fails, the new revision is already serving: decide with §3.

Changes to `docs/**` and `*.md` alone do not release. By hand: Actions → Deploy → Run workflow on `main` (`force` releases a commit that is already live).

## 2. One-time setup (owner)
1. In [Cloud Shell](https://shell.cloud.google.com), as an owner of both Google projects:
   ```bash
   gh auth login   # optional: then the script also sets the two GitHub secrets
   git clone https://github.com/yotamfried-ux/Appointment-scheduling-system && cd Appointment-scheduling-system
   bash scripts/ops/setup-github-deploy.sh
   ```
   It shows what it will create and asks before doing it. It asks once for the address of the database as the role that owns the tables; that value goes straight to Secret Manager. If a secret already holds it, answer `secret:NAME`. It also creates the scheduled jobs that are missing (`docs/runbooks/jobs.md`).
2. Only if you skipped `gh auth login`: add the two names it prints as repository secrets: `GCP_WIF_PROVIDER`, `GCP_DEPLOYER_SA`. They are not keys: Google accepts them only from `deploy.yml` on `main` of this repository.
3. Keep a copy of `PAYMENTS_ENCRYPTION_KEY` (Secret Manager) in a safe place. Losing it means every business connects its payment provider again.
4. `gcloud builds triggers list --project tori-appointments-d2r` should be empty. A trigger on `cloudbuild.yaml` would be a second, unchecked way to deploy.

**NOT TESTED against Google Cloud**: the workflow and the setup script were written and rehearsed without cloud access (image, migrations and live checks ran locally; the setup ran against a recording stand-in for `gcloud`).

## 3. Rollback
**The application, under a minute.** Every release stays as a revision:
```bash
P="--project tori-appointments-d2r --region us-central1"
gcloud run revisions list --service tori-appointments-staging $P
gcloud run services update-traffic tori-appointments-staging $P --to-revisions=<previous revision>=100
curl -s https://tori-appointments-staging-22krbig4zq-uc.a.run.app/api/health   # releaseSha = the commit that answers
```
Then revert the commit on `main` through a pull request; otherwise the next merge brings it back.

**The database is forward-only.** Never drop or reset. A bad function or policy is fixed by a new file in `db/migrations/`. A file that was applied may not be edited: the release stops on a changed checksum. New migrations must keep the previous revision working (add first, remove in a later release), because it serves while they run.

**Releases when Actions is unavailable:** apply the migrations (`DB_URL=... scripts/db/migrate-live.sh plan`, then `apply`, through the Cloud SQL Auth Proxy, after a backup), then `gcloud builds submit --config cloudbuild.yaml --substitutions=_MIGRATIONS_APPLIED=yes .`

## 4. Emergency switches
- **Stop outgoing mail and jobs:** pause the Cloud Scheduler jobs (`docs/runbooks/jobs.md`). Bookings continue; messages wait in `notification_log`.
- **Suspend one business:** `POST /api/admin/business/suspension` (platform admin with a second factor).

## 5. Governance
Changes reach `main` through a pull request, with CODEOWNERS on migrations, workflows, security and payments. `scripts/verify-governance.mjs` compares with the release of PR #51 and is kept as a record of that release; it fails by design after any later code change.
