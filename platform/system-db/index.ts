import "server-only";
import { isPreviewWithoutDb } from "@/lib/preview-isolation";
import { createPgClient } from "@/lib/db/pg-client";
import type { SupabaseClient } from "@/lib/db-stub";

export function systemDb(): SupabaseClient {
  if (isPreviewWithoutDb()) {
    throw new Error("system-db is disabled in Preview environment (isolated, no database).");
  }
  return createPgClient();
}
