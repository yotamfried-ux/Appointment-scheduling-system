import "server-only";
import { createToriCloudSqlClient, type SupabaseClient } from "@/lib/cloudsql-client";

export function systemDb(): SupabaseClient {
  return createToriCloudSqlClient(null, true);
}
