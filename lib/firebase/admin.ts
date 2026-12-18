import "server-only";
import { applicationDefault, getApps, initializeApp, type App } from "firebase-admin/app";
import { getAuth, type TenantAwareAuth } from "firebase-admin/auth";

const APP_NAME = "tori-firebase-admin";

export function getFirebaseProjectId(): string {
  const projectId =
    process.env.FIREBASE_PROJECT_ID?.trim() ||
    process.env.GOOGLE_CLOUD_PROJECT?.trim() ||
    process.env.GCLOUD_PROJECT?.trim();
  if (!projectId) {
    throw new Error("FIREBASE_PROJECT_ID is not configured.");
  }
  return projectId;
}

export function getToriTenantId(): string {
  const tenantId = process.env.FIREBASE_TENANT_ID_TORI?.trim();
  if (!tenantId) {
    throw new Error("FIREBASE_TENANT_ID_TORI is not configured.");
  }
  return tenantId;
}

export function getFirebaseAdminApp(): App {
  const existing = getApps().find((a) => a.name === APP_NAME);
  if (existing) return existing;

  return initializeApp(
    {
      credential: applicationDefault(),
      projectId: getFirebaseProjectId(),
    },
    APP_NAME,
  );
}

/**
 * Always returns the tenant-scoped Auth client for Tori (`FIREBASE_TENANT_ID_TORI`).
 * Never use the default non-tenant `getAuth()` for token/session verification because
 * default Auth does not reject tokens issued for other tenants.
 */
export function getTenantAuth(): TenantAwareAuth {
  const app = getFirebaseAdminApp();
  return getAuth(app).tenantManager().authForTenant(getToriTenantId());
}
