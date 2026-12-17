/**
 * "Production-like" = APP_ENV=production OR any `NODE_ENV=production` process (a Cloud Run container, `next start`).
 * Every dev/test convenience is off here. The E2E server opts out explicitly with ALLOW_NON_PRODUCTION_DEFAULTS=1;
 * `check:env` refuses that flag in a real production environment.
 */
export const isProductionLike = () =>
  process.env.APP_ENV === "production" ||
  (process.env.NODE_ENV === "production" && process.env.ALLOW_NON_PRODUCTION_DEFAULTS !== "1");

export { isPreviewEnvironment, isPreviewWithoutDb } from "@/lib/preview-isolation";
