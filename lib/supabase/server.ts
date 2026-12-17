import { isPreviewWithoutDb } from "@/lib/preview-isolation";
import { createPgClient } from "@/lib/db/pg-client";
import { createFirebaseAuthAdapter } from "@/lib/auth/firebase-adapter";
import { getServerSession } from "@/lib/auth/firebase-session";
import type { SupabaseClient } from "@/lib/db-stub";

export async function createClient(): Promise<SupabaseClient> {
  if (isPreviewWithoutDb()) {
    throw new Error("Database is disabled in this Preview environment because no isolated database is configured.");
  }

  const session = await getServerSession();
  const auth = createFirebaseAuthAdapter(async () => session);

  return createPgClient("public", {
    session: session
      ? {
          userId: session.appUserId,
          jwt: session.jwt,
        }
      : null,
    auth,
  });
}
