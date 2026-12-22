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
| CI/CD | Google Cloud Build + GitHub Actions | cloudbuild.yaml, .github/workflows/ci.yml | `ACTIVE` |

---

## 2. Retired / Superseded Providers

- **Supabase** (`RETIRED`): appointment-system-frankfurt migrated to Cloud SQL tori_db (29/29 tables). Historical supabase/migrations/*.sql retained as PostgreSQL schema source.
- **Vercel** (`RETIRED`): Migrated to Cloud Run tori-appointments-staging.

---

## 3. Verification & Deployment Procedures

- Staging URL: `https://tori-appointments-staging-22krbig4zq-uc.a.run.app` (HTTP 200 verified).
- Verify DB/build via PostgreSQL 15+ and `cloudbuild.yaml` (`npm run typecheck`, `npm test`, `npm run build`). Do NOT initialize hosted Supabase.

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

- Stage 17 (payments): migrations `20261222000000`, `20261222010000` and `20261222020000` must be applied to `tori_db` BEFORE the new revision is deployed (`docs/runbooks/payments.md`).
- Cloud Scheduler: whether the jobs in `docs/runbooks/jobs.md` exist, `payments` included, was not verified from the repository.
- External services called by the app when a business connects them: SUMIT, Grow, Morning, iCount; Meta WhatsApp when configured. None tested with a live account.
- Custom domain cutover (turim.d2ryf.com) and removal of transitional SUPABASE_* env vars.
