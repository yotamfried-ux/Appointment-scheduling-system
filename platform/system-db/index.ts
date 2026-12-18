import "server-only";
import { isPreviewWithoutDb } from "@/lib/preview-isolation";
import { createServicePgClient } from "@/lib/db/pg-client";
import { createFirebaseAuthAdapter } from "@/lib/auth/firebase-adapter";
import type { SupabaseClient } from "@/lib/db-stub";

/**
 * Privileged database client using the dedicated `tori_service` role pool.
 * Must ONLY be used by server-side cron jobs, webhooks, public RPCs, admin/system operations,
 * and identity sync — never for user-facing RLS-scoped queries.
 */
export function systemDb(): SupabaseClient {
  if (isPreviewWithoutDb()) {
    throw new Error("system-db is disabled in Preview environment (isolated, no database).");
  }
  const auth = createFirebaseAuthAdapter(async () => null);
  return createServicePgClient("public", { auth });
}
