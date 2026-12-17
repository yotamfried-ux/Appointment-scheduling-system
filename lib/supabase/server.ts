import { isPreviewWithoutDb } from "@/lib/preview-isolation";
import { createPgClient } from "@/lib/db/pg-client";
import type { SupabaseClient } from "@/lib/db-stub";

export async function createClient(): Promise<SupabaseClient> {
  if (isPreviewWithoutDb()) {
    throw new Error("Database is disabled in this Preview environment because no isolated database is configured.");
  }
  return createPgClient();
}
