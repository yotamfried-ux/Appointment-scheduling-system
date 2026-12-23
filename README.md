> **[INFRASTRUCTURE.md](INFRASTRUCTURE.md) (2026-12-11):** המערכת עברה מ-Supabase ו-Vercel ל-**Google Cloud** (`tori-appointments-d2r`: Cloud Run `tori-appointments-staging` + Cloud SQL `tori_db` ב-`d2r-shared-pg`). אין לאתחל Supabase או Vercel.

# Appointment Scheduling System

מערכת SaaS רב-דיירית לקביעת תורים לעסקים קטנים: Next.js על Google Cloud Run, PostgreSQL ב-Cloud SQL והתחברות דרך Google Identity Platform.

## מסמכים (שלב התכנון)
1. [סיכום Project 8 ופיצ'רים](docs/01-project-8-summary.md)
2. [Engineering-OS — מה ניקח](docs/02-engineering-os-leverage.md)
3. [ארכיטקטורה, תוכנית שלבים והחלטות פתוחות](docs/03-architecture-and-plan.md)
4. [קטלוג תרחישים (133) ומיפוי לבדיקות ושלבים](docs/04-scenarios-catalog.md)
5. [ארכיטקטורת סייבר ואבטחת מידע](docs/05-security-architecture.md)

[יומן החלטות](docs/00-decisions.md)

## פיתוח מקומי
```bash
npm ci
npm run db:local                    # PostgreSQL מקומי: בונה מסד מהמיגרציות (מקבל כתובת מנהל ושם מסד)
cp .env.example .env.local          # ולמלא כתובות מקומיות
npm run dev
```
בדיקות: `npm run check` (lint+types+unit) · `npm run test:db` · `npm run build` ואז `npm run test:browser` ו-`npm run test:e2e`. בדיקות המסד והדפדפן צריכות `TEST_DATABASE_ADMIN_URL` של PostgreSQL מקומי.
פריסה: מיזוג ל-`main` ([docs/runbooks/release-and-rollback.md](docs/runbooks/release-and-rollback.md)).
כלים וסקילים: [docs/06-tooling-register.md](docs/06-tooling-register.md) · חוקי עבודה: [CLAUDE.md](CLAUDE.md).

## Authentication (Firebase / Identity Platform Multi-Tenant + TOTP)
Tori uses Google Cloud Identity Platform with multi-tenancy enabled and TOTP-only 2FA (no SMS MFA):
- **Server (`firebase-admin`):** Authenticates via Application Default Credentials (no key file) and verifies all ID tokens and session cookies exclusively through `getAuth().tenantManager().authForTenant(process.env.FIREBASE_TENANT_ID_TORI)` with an explicit `decoded.firebase.tenant === FIREBASE_TENANT_ID_TORI` assertion.
- **Client (`firebase/auth`):** Sets `auth.tenantId = process.env.NEXT_PUBLIC_FIREBASE_TENANT_ID_TORI` and exchanges ID tokens for HttpOnly `tori_session` cookies via `POST /api/auth/session`.
- **Database RLS:** User-facing queries execute on the `tori_app` pool inside a single transaction (`BEGIN` -> `set_config('app.current_user_id', ...)` + `set_config('app.current_jwt', ...)` -> query/RPC -> `COMMIT`). Admin, cron, webhook, and identity-sync paths use the separate `tori_service` pool (`SERVICE_DATABASE_URL`).
- **Required env vars:** `FIREBASE_PROJECT_ID`, `FIREBASE_TENANT_ID_TORI`, `NEXT_PUBLIC_FIREBASE_TENANT_ID_TORI`, `NEXT_PUBLIC_FIREBASE_API_KEY`, `NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN`, `CLOUD_SQL_DATABASE_URL` (or `DATABASE_URL`), and `SERVICE_DATABASE_URL`. See [.env.example](.env.example).
