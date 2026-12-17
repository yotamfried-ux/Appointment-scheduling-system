#!/usr/bin/env node
// Seeds the LOCAL/staging test stack for a security scan: two separate businesses with their own owners
// in Firebase Identity Platform (Tori tenant) + Cloud SQL (`tori_db`).
import { writeFileSync } from "node:fs";
import { applicationDefault, getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { Pool } from "pg";

const projectId = process.env.FIREBASE_PROJECT_ID || process.env.GOOGLE_CLOUD_PROJECT;
const tenantId = process.env.FIREBASE_TENANT_ID_TORI;
const dbUrl = process.env.SERVICE_DATABASE_URL || process.env.DATABASE_URL || process.env.CLOUD_SQL_DATABASE_URL;
if (!projectId || !tenantId || !dbUrl) {
  throw new Error("FIREBASE_PROJECT_ID, FIREBASE_TENANT_ID_TORI, and DATABASE_URL are required.");
}

const PASSWORD = "Scan-Account-Pass-2026-xK9";
const hours = [0, 1, 2, 3, 4]
  .map((weekday) => ({ weekday, open: true, windows: [{ from: "09:00", to: "18:00" }] }))
  .concat([
    { weekday: 5, open: false, windows: [{ from: "09:00", to: "13:00" }] },
    { weekday: 6, open: false, windows: [{ from: "09:00", to: "17:00" }] },
  ]);
const services = [
  { name: "תספורת", durationMinutes: 30, priceNis: 80 },
  { name: "צבע", durationMinutes: 60, priceNis: 200 },
];

const app = getApps()[0] ?? initializeApp({ credential: applicationDefault(), projectId });
const tenantAuth = getAuth(app).tenantManager().authForTenant(tenantId);
const pool = new Pool({ connectionString: dbUrl });
const lines = ["Local test accounts for the security scan"];

try {
  for (const label of ["owner-a", "owner-b"]) {
    const email = `${label}@scan.example.com`;
    let fbUser;
    try {
      fbUser = await tenantAuth.createUser({ email, password: PASSWORD, emailVerified: true });
    } catch (err) {
      if (err?.code === "auth/email-already-exists") {
        fbUser = await tenantAuth.getUserByEmail(email);
      } else {
        throw err;
      }
    }

    const upsert = await pool.query(
      `INSERT INTO public.app_users (tenant_id, firebase_uid, email, email_confirmed_at)
       VALUES ($1, $2, $3, now())
       ON CONFLICT (tenant_id, firebase_uid) DO UPDATE
         SET email = EXCLUDED.email, email_confirmed_at = COALESCE(public.app_users.email_confirmed_at, now()), updated_at = now()
       RETURNING id`,
      [tenantId, fbUser.uid, email],
    );
    const appUserId = upsert.rows[0].id;
    const slug = `scan-${label}`;

    const client = await pool.connect();
    let bizId;
    try {
      await client.query("BEGIN");
      await client.query(
        "SELECT set_config('app.current_user_id', $1, true), set_config('app.current_jwt', $2, true)",
        [appUserId, JSON.stringify({ sub: appUserId, email, email_verified: true, aal: "aal1" })],
      );
      const made = await client.query(
        "SELECT * FROM public.create_business(p_name => $1, p_kind => $2, p_phone => $3, p_slug => $4, p_services => $5::jsonb, p_hours => $6::jsonb)",
        [`עסק ${label}`, "barber", "+972501234567", slug, JSON.stringify(services), JSON.stringify(hours)],
      );
      bizId = made.rows[0].id;
      await client.query("SELECT * FROM public.publish_business(p_business => $1)", [bizId]);
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      throw err;
    } finally {
      client.release();
    }

    lines.push(`${label}: ${email}  business id ${bizId}  public page /book/${slug}`);
  }
} finally {
  await pool.end();
}

lines.push("Both owners are normal business owners (no platform admin). Owner A must not reach owner B's data.");
writeFileSync("strix-credentials.txt", lines.join("\n") + "\n");
console.log(lines.join("\n"));
