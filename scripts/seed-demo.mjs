#!/usr/bin/env node
// Seeds a demo business owner in Identity Platform (Tori tenant) and Cloud SQL (`tori_db`).
import { randomBytes } from "node:crypto";
import { applicationDefault, getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { Pool } from "pg";

const projectId = process.env.FIREBASE_PROJECT_ID || process.env.GOOGLE_CLOUD_PROJECT;
const tenantId = process.env.FIREBASE_TENANT_ID_TORI;
const dbUrl = process.env.SERVICE_DATABASE_URL || process.env.DATABASE_URL || process.env.CLOUD_SQL_DATABASE_URL;
const email = (process.env.DEMO_EMAIL || "demo@example.com").trim().toLowerCase();
const siteUrl = (process.env.APP_URL || process.env.NEXT_PUBLIC_SITE_URL || "").replace(/\/$/, "");
const args = process.argv.slice(2);
const confirm = args.find((a) => a.startsWith("--confirm-project="))?.split("=")[1];
const resetPassword = args.includes("--reset-password");

const fail = (m) => {
  console.error(`seed-demo: ${m}`);
  process.exit(1);
};
if (!projectId || !tenantId || !dbUrl) {
  fail("FIREBASE_PROJECT_ID, FIREBASE_TENANT_ID_TORI, and SERVICE_DATABASE_URL/DATABASE_URL are required");
}
if (confirm !== projectId) {
  fail(`refusing to run: pass --confirm-project=${projectId} to confirm target project`);
}

const app = getApps()[0] ?? initializeApp({ credential: applicationDefault(), projectId });
const tenantAuth = getAuth(app).tenantManager().authForTenant(tenantId);
const pool = new Pool({ connectionString: dbUrl });

const password = `${randomBytes(9).toString("base64url")}-Aa1`;
let printedPassword = null;
let fbUser;

try {
  try {
    fbUser = await tenantAuth.createUser({ email, password, emailVerified: true });
    printedPassword = password;
  } catch (err) {
    if (err?.code === "auth/email-already-exists") {
      fbUser = await tenantAuth.getUserByEmail(email);
      if (resetPassword) {
        fbUser = await tenantAuth.updateUser(fbUser.uid, { password, emailVerified: true });
        printedPassword = password;
      }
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

  let slug;
  const existing = await pool.query(
    `SELECT b.slug FROM public.business_members bm JOIN public.businesses b ON b.id = bm.business_id WHERE bm.user_id = $1 LIMIT 1`,
    [appUserId],
  );
  if (existing.rows.length > 0) {
    slug = existing.rows[0].slug;
  } else {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        "SELECT set_config('app.current_user_id', $1, true), set_config('app.current_jwt', $2, true)",
        [appUserId, JSON.stringify({ sub: appUserId, email, email_verified: true, aal: "aal1" })],
      );
      const services = [
        { name: "תספורת גברים", durationMinutes: 30, priceNis: 80 },
        { name: "צבע", durationMinutes: 60, priceNis: 200 },
        { name: "עיצוב זקן", durationMinutes: 20, priceNis: 40 },
      ];
      const day = (weekday) => ({
        weekday,
        open: weekday <= 4,
        windows: weekday <= 4 ? [{ from: "09:00", to: "18:00" }] : [],
      });
      const made = await client.query(
        "SELECT * FROM public.create_business(p_name => $1, p_kind => $2, p_phone => $3, p_slug => $4, p_services => $5::jsonb, p_hours => $6::jsonb)",
        ["מספרת הדגמה", "barber", "+972501234567", "demo-barber", JSON.stringify(services), JSON.stringify([0, 1, 2, 3, 4, 5, 6].map(day))],
      );
      const biz = made.rows[0];
      await client.query("SELECT * FROM public.publish_business(p_business => $1)", [biz.id]);
      await client.query("COMMIT");
      slug = biz.slug;
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  console.log("\nDemo ready.");
  console.log(`  Sign in:   ${siteUrl || "<your site>"}/auth/login`);
  console.log(`  E-mail:    ${email}`);
  console.log(printedPassword ? "  Password:  generated (use --reset-password to rotate)" : "  Password:  unchanged");
  console.log(`  Booking page for customers:  ${siteUrl || "<your site>"}/book/${slug}`);
} finally {
  await pool.end();
}
