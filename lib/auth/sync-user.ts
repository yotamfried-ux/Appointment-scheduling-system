import "server-only";
import { getServicePgPool } from "@/lib/db/pg-client";

export interface SyncAppUserInput {
  tenantId: string;
  firebaseUid: string;
  email: string | null;
  emailVerified: boolean;
}

export interface AppUserRow {
  id: string;
  tenant_id: string;
  firebase_uid: string;
  email: string | null;
  email_confirmed_at: string | null;
}

/**
 * Upserts the Firebase tenant user into `public.app_users` using the dedicated `tori_service` pool.
 * Preserves legacy UUID ownership if a verified user matches a migrated `legacy:<uuid>` row by email.
 * Updates `email_confirmed_at` whenever `emailVerified` transitions from false -> true.
 */
export async function syncAppUser(input: SyncAppUserInput): Promise<AppUserRow> {
  const pool = getServicePgPool();
  const client = await pool.connect();
  const normalizedEmail = input.email ? input.email.trim().toLowerCase() : null;

  try {
    await client.query("BEGIN");

    // 1. Check existing row by (tenant_id, firebase_uid)
    const existing = await client.query<AppUserRow>(
      `SELECT id, tenant_id, firebase_uid, email, email_confirmed_at
       FROM public.app_users
       WHERE tenant_id = $1 AND firebase_uid = $2
       LIMIT 1`,
      [input.tenantId, input.firebaseUid],
    );

    if (existing.rows.length > 0) {
      const row = existing.rows[0];
      const needsEmailUpdate = normalizedEmail !== null && row.email !== normalizedEmail;
      const needsConfirmUpdate = input.emailVerified && !row.email_confirmed_at;
      const needsUnconfirmUpdate = !input.emailVerified && row.email_confirmed_at !== null;

      if (needsEmailUpdate || needsConfirmUpdate || needsUnconfirmUpdate) {
        const updated = await client.query<AppUserRow>(
          `UPDATE public.app_users
           SET email = COALESCE($3, email),
               email_confirmed_at = CASE
                 WHEN $4::boolean THEN COALESCE(email_confirmed_at, now())
                 ELSE NULL
               END,
               updated_at = now()
           WHERE id = $1 AND tenant_id = $2
           RETURNING id, tenant_id, firebase_uid, email, email_confirmed_at`,
          [row.id, input.tenantId, normalizedEmail, input.emailVerified],
        );
        await client.query("COMMIT");
        return updated.rows[0];
      }

      await client.query("COMMIT");
      return row;
    }

    // 2. If email is verified, link an existing migrated legacy placeholder row (firebase_uid LIKE 'legacy:%')
    if (input.emailVerified && normalizedEmail) {
      const legacy = await client.query<AppUserRow>(
        `SELECT id, tenant_id, firebase_uid, email, email_confirmed_at
         FROM public.app_users
         WHERE tenant_id = $1
           AND lower(email) = $2
           AND firebase_uid LIKE 'legacy:%'
         LIMIT 1`,
        [input.tenantId, normalizedEmail],
      );
      if (legacy.rows.length > 0) {
        const linked = await client.query<AppUserRow>(
          `UPDATE public.app_users
           SET firebase_uid = $2,
               email = $3,
               email_confirmed_at = COALESCE(email_confirmed_at, now()),
               updated_at = now()
           WHERE id = $1
           RETURNING id, tenant_id, firebase_uid, email, email_confirmed_at`,
          [legacy.rows[0].id, input.firebaseUid, normalizedEmail],
        );
        await client.query("COMMIT");
        return linked.rows[0];
      }
    }

    // 3. Insert new app_users mapping (idempotent on concurrent requests)
    const inserted = await client.query<AppUserRow>(
      `INSERT INTO public.app_users (tenant_id, firebase_uid, email, email_confirmed_at)
       VALUES ($1, $2, $3, CASE WHEN $4::boolean THEN now() ELSE NULL END)
       ON CONFLICT (tenant_id, firebase_uid) DO UPDATE
         SET email = COALESCE(EXCLUDED.email, public.app_users.email),
             email_confirmed_at = CASE
               WHEN $4::boolean THEN COALESCE(public.app_users.email_confirmed_at, now())
               ELSE NULL
             END,
             updated_at = now()
       RETURNING id, tenant_id, firebase_uid, email, email_confirmed_at`,
      [input.tenantId, input.firebaseUid, normalizedEmail, input.emailVerified],
    );

    await client.query("COMMIT");
    return inserted.rows[0];
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch {
      /* ignore rollback failure */
    }
    throw err;
  } finally {
    client.release();
  }
}

export async function findAppUserById(appUserId: string): Promise<AppUserRow | null> {
  const pool = getServicePgPool();
  const res = await pool.query<AppUserRow>(
    `SELECT id, tenant_id, firebase_uid, email, email_confirmed_at
     FROM public.app_users
     WHERE id = $1
     LIMIT 1`,
    [appUserId],
  );
  return res.rows[0] ?? null;
}

export async function findAppUserByFirebaseUid(tenantId: string, firebaseUid: string): Promise<AppUserRow | null> {
  const pool = getServicePgPool();
  const res = await pool.query<AppUserRow>(
    `SELECT id, tenant_id, firebase_uid, email, email_confirmed_at
     FROM public.app_users
     WHERE tenant_id = $1 AND firebase_uid = $2
     LIMIT 1`,
    [tenantId, firebaseUid],
  );
  return res.rows[0] ?? null;
}
