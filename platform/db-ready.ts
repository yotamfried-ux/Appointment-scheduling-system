import "server-only";
import { classifyDbFailure } from "@/platform/db-failure";
import { missingPublicConfig, missingServerConfig } from "@/platform/public-config";
import { pingDatabase } from "@/lib/db/pg-client";

/** Can this instance reach its database right now? One cheap read with a short timeout; never throws, never says why to the caller (the reason is a fixed word in the server log). */
export async function databaseReady(timeoutMs = 2000): Promise<boolean> {
  // Compiled-in values: read with the literal names so the bundler inlines them exactly as it does for the pages.
  const databaseUrl = process.env.DATABASE_URL || process.env.CLOUD_SQL_DATABASE_URL;
  const missing = [
    ...missingPublicConfig({ siteUrl: process.env.NEXT_PUBLIC_SITE_URL }),
    ...missingServerConfig({ bookingTokenSecret: process.env.BOOKING_TOKEN_SECRET, databaseUrl }), // a deployment that cannot sign a booking is not ready
  ];
  if (missing.length > 0) {
    console.error(JSON.stringify({ event: "public_config_missing", variables: missing }));
    return false;
  }
  try {
    const ok = await pingDatabase(timeoutMs);
    if (!ok) console.error(JSON.stringify({ event: "db_not_ready", reason: "unknown" }));
    return ok;
  } catch (e) {
    console.error(JSON.stringify({ event: "db_not_ready", reason: classifyDbFailure(e) }));
    return false;
  }
}
