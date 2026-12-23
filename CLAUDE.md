> **[INFRASTRUCTURE.md](INFRASTRUCTURE.md) (2026-12-11):** Hosted **Supabase** and **Vercel** are **RETIRED**. This project runs on **Google Cloud Run** (`tori-appointments-staging` in `tori-appointments-d2r`) + **Cloud SQL** (`tori_db` in `d2r-shared-pg`). Do NOT use Supabase or Vercel connectors/MCPs.

# CLAUDE.md — Appointment Scheduling System

Multi-tenant appointment-booking SaaS for small businesses (Hebrew/RTL first). Rebuild of "Project 8" on Next.js, Google Cloud Run, Cloud SQL (PostgreSQL) and Identity Platform.

## Read first
`docs/00-decisions.md` → `docs/03-architecture-and-plan.md` → `docs/04-scenarios-catalog.md` → `docs/05-security-architecture.md`.

## Working rules
1. **Plan before code.** Non-trivial task ⇒ short Route Plan in `docs/plans/<task>.md` (scenarios IDs, layers, evidence) — see `docs/plans/stage-0-foundation.md`.
2. **Prefer vetted templates/official generators** over writing from scratch; record the source + what was adapted.
3. **Tests first for behavior.** Every scenario ID you touch gets a test at the lowest layer that can falsify it, plus an E2E/DB test if wiring matters. Show a **negative control** (test fails for the right reason on a deliberately broken version).
4. **Evidence, not claims.** Report PASS/FAIL/PARTIAL/BLOCKED/NOT TESTED with the exact SHA. Mock-backed ≠ integration evidence. Never claim "secure".
5. **Before any library API use, check current docs (Context7) and run `npm run typecheck` after installing**.
6. **Security guardrails** (docs/05): RLS enabled+forced on every public table; no anon grants; `SECURITY DEFINER` only in `private` with `search_path=''`; secret-key client only via `platform/system-db`; Zod at every boundary; tenant always from session; no PII in logs; email links never change state on GET.
7. DB changes: forward-only migration in `db/migrations`, test in `tests/db` (real PostgreSQL), `private.lint_violations()` must be empty.

## Commands
`npm run lint` · `npm run typecheck` · `npm test` · `npm run build` · `npm run db:local` · `npm run test:db` · `npm run test:browser` · `npm run test:e2e` (both need a build; database and browser tests need `TEST_DATABASE_ADMIN_URL`, a loopback PostgreSQL) · release: merge to `main` (`docs/runbooks/release-and-rollback.md`)

## Tooling in this repo
Full register (installed / deliberately skipped / later): `docs/06-tooling-register.md`.
- Plugins (declared in `.claude/settings.json`): **superpowers** (TDD, debugging, plans, verification, review), **ui-ux-pro-max**, **design** (accessibility-review, design-critique, ux-copy).
- Code graph: **graphify** (local-only `graphify-out/`; `npm run graph:build`; query the `graphify` MCP before grepping a growing codebase).
- MCP (`.mcp.json`, pinned): Playwright, Chrome DevTools. Project commands: `/design-review` (needs a live preview), `/pragmatic-code-review`. Built-in: `/security-review`, `/code-review`, `/simplify`.
- Cloud connectors: GitHub, Context7 (current docs before any library API), Figma.
- Security scanners: gitleaks, trivy, osv-scanner (CI + local), CodeQL (CI).


## Mandatory Infrastructure Rules (All AI Agents)

1. **Read `INFRASTRUCTURE.md` and `docs/infrastructure/manifest.json` first** before planning or implementing any task.
2. **Determine the target environment** (local, CI, staging, or production) before running commands.
3. **Verify infrastructure facts** against live cloud/repo configuration when documentation appears outdated or contradictory.
4. **Use only verified infrastructure** appropriate to this project and environment (see `INFRASTRUCTURE.md`).
5. **NEVER initialize a retired provider** (e.g., Supabase, Vercel, Render, Hetzner n8n, Azure, Upstash) based on historical documentation.
6. **Never assume infrastructure used in another project** applies to this project.
7. **Use the correct verification and deployment commands** documented in `INFRASTRUCTURE.md`.
8. **Respect the Zero Local Projects policy:** prefer GitHub APIs, remote CI, and GCP over downloading/running heavyweight stacks locally.
9. **Update `INFRASTRUCTURE.md` and `docs/infrastructure/manifest.json`** whenever infrastructure changes.
10. **Escalate genuine unresolved infrastructure contradictions** rather than guessing.
