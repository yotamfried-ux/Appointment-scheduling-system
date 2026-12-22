# Appointment-scheduling-system (Tori) Infrastructure Contract (Canonical)

**Last Verified:** 2026-12-11
**Classification:** `MIGRATED`
**Purpose:** Multi-tenant Hebrew/RTL appointment scheduling SaaS (turim.d2ryf.com).
**GCP Project(s):** `tori-appointments-d2r`, `d2r-management`

---

## 1. Verified Current Architecture

| Layer | Provider / Service | Resource / Details | Status |
| :--- | :--- | :--- | :--- |
| Application Hosting | Google Cloud Run | tori-appointments-staging (us-central1) | `ACTIVE` |
| Migration Jobs | Google Cloud Run Jobs | auth-migrator, pg-migrator, tori-schema-sync | `ACTIVE` |
| Database | Google Cloud SQL (PostgreSQL) | d2r-shared-pg / tori_db (29 tables, cross-project in d2r-management) | `ACTIVE_SHARED` |
| Email | Resend | RESEND_API_KEY, RESEND_WEBHOOK_SECRET, EMAIL_FROM | `ACTIVE` |
| Secrets | Google Secret Manager | 17 secrets in tori-appointments-d2r | `ACTIVE` |
| CI/CD | GitHub Actions | `.github/workflows/deploy.yml` (merge to `main`: checks, image, migrations, release) and `ci.yml`; `cloudbuild.yaml` is the emergency path | `CONFIGURED`, waits for the one-time setup |

---

## 2. Retired / Superseded Providers

- **Supabase** (`RETIRED`): appointment-system-frankfurt migrated to Cloud SQL tori_db (29/29 tables). The migrations moved to `db/migrations/*.sql` (2026-12-22).
- **Vercel** (`RETIRED`): Migrated to Cloud Run tori-appointments-staging.

---

## 3. Verification & Deployment Procedures

- Staging URL: `https://tori-appointments-staging-22krbig4zq-uc.a.run.app` (HTTP 200 verified).
- Release, one-time setup and rollback: `docs/runbooks/release-and-rollback.md`. Migrations: `scripts/db/migrate-live.sh` (ledger `private.schema_migrations`). Live checks: `CLOUD_URL=<address> npx playwright test --config playwright.cloud.config.ts --grep-invert "@writes"`.

---

## 4. Required Environment Variable Names (No Values)

- `CLOUD_SQL_DATABASE_URL`
- `APP_URL`
- `NEXT_PUBLIC_SITE_URL`
- `BOOKING_TOKEN_SECRET`
- `CRON_SECRET`
- `RESEND_API_KEY`
- `RESEND_WEBHOOK_SECRET`
- `EMAIL_FROM`
- `SERVICE_DATABASE_URL`
- `FIREBASE_PROJECT_ID`
- `FIREBASE_TENANT_ID_TORI`
- `NOTIFICATIONS_PEPPER`
- `BILLING_PROVIDER`
- `PAYMENTS_ENCRYPTION_KEY`

Optional (stage 17, added in code 2026-12-22, **not yet set in Cloud Run**; neither is `PAYMENTS_ENCRYPTION_KEY`):

- `SUMIT_COMPANY_ID`
- `SUMIT_API_KEY`
- `PAYMENTS_ENCRYPTION_KEY_PREVIOUS`
- `WHATSAPP_PHONE_NUMBER_ID`
- `WHATSAPP_ACCESS_TOKEN`
- `WHATSAPP_TEMPLATE_PAYMENT`
- `WHATSAPP_TEMPLATE_DEPOSIT`
- `WHATSAPP_TEMPLATE_LANGUAGE`
- `WHATSAPP_API_VERSION`

---

## 5. Evidence & Migration History

- gcloud run services list --project=tori-appointments-d2r
- gcloud run jobs list --project=tori-appointments-d2r
- gcloud secrets list --project=tori-appointments-d2r

---

## 6. Unresolved Questions / Limitations

- Stage 17 (payments): migrations `20261222000000`, `20261222010000`, `20261222020000` and `20261222030000` are applied by the first run of `deploy.yml`, before the new revision.
- `deploy.yml` never ran: GitHub Actions is blocked by a budget and the Google identity for it does not exist yet (`scripts/ops/setup-github-deploy.sh`).
- The Cloud Run jobs `pg-migrator`, `auth-migrator` and `tori-schema-sync` were not inspected; if one reads `supabase/migrations`, that folder is now `db/migrations`. `deploy.yml` replaces them.
- Cloud Scheduler: whether the jobs in `docs/runbooks/jobs.md` exist, `payments` included, was not verified from the repository.
- External services called by the app when a business connects them: SUMIT, Grow, Morning, iCount; Meta WhatsApp when configured. None tested with a live account.
- Custom domain cutover (turim.d2ryf.com) and removal of transitional SUPABASE_* env vars from Cloud Run and Secret Manager (the code reads none of them; `deploy.yml` warns while they exist). The Vercel project is still connected to the GitHub repository: owner to disconnect.
