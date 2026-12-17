import "server-only";
import { isPreviewWithoutDb } from "@/lib/preview-isolation";
import { notMigratedError, type SupabaseClient } from "@/lib/db-stub";

export function systemDb(): SupabaseClient {
  if (isPreviewWithoutDb()) {
    throw new Error("system-db is disabled in Preview environment (isolated, no database).");
  }
  throw notMigratedError("platform/system-db.systemDb");
}
