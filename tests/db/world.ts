import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { createPgClient } from "@/lib/db/pg-client";
import type { OwnerCtx } from "@/modules/booking/owner/service";

const url = (user: string) => {
  const u = new URL(process.env.TEST_DATABASE_ADMIN_URL!);
  u.pathname = "/tori_test";
  u.username = user;
  u.password = user === "postgres" ? u.password : "local-only";
  return u.href;
};
export const appUrl = () => url("tori_app");
export const serviceUrl = () => url("tori_service");

/** Point the application's own pools at the test database: user requests as tori_app, system paths as tori_service. */
export function withTestDatabase() {
  process.env.DATABASE_URL = appUrl();
  process.env.SERVICE_DATABASE_URL = serviceUrl();
}

const admin = () => (adminPool ??= new Pool({ connectionString: url(new URL(process.env.TEST_DATABASE_ADMIN_URL!).username || "postgres"), max: 3 }));
let adminPool: Pool | undefined;
export const sql = async <T = Record<string, unknown>>(text: string, values: unknown[] = []) => (await admin().query(text, values)).rows as T[];

export interface Shop {
  userId: string;
  businessId: string;
  resourceId: string;
  serviceId: string;
  ctx: OwnerCtx;
}

/** A real business created through the same RPC the app uses, seen through the signed-in owner's own (RLS-bound) client. */
export async function shop(name = "מספרת הבדיקה"): Promise<Shop> {
  const userId = randomUUID();
  await sql("insert into public.app_users (id, tenant_id, firebase_uid, email, email_confirmed_at) values ($1,'t',$2,$3,now())", [userId, userId, `${userId}@example.com`]);
  const supabase = createPgClient("public", { session: { userId, jwt: { sub: userId, aal: "aal1" } } });
  const businessId = randomUUID();
  await sql("insert into public.profiles (id) values ($1) on conflict do nothing", [userId]);
  await sql("insert into public.businesses (id, name, slug, kind, timezone, created_by) values ($1,$2,$3,'barber','Asia/Jerusalem',$4)", [businessId, name, `shop-${businessId.slice(0, 8)}`, userId]);
  await sql("insert into public.business_members (business_id, user_id, role) values ($1,$2,'owner') on conflict do nothing", [businessId, userId]);
  const [r] = await sql<{ id: string }>("select id from public.resources where business_id=$1 limit 1", [businessId]);
  const resourceId = r?.id ?? (await sql<{ id: string }>("insert into public.resources (business_id, name) values ($1,'ראשי') returning id", [businessId]))[0].id;
  const [s] = await sql<{ id: string }>("insert into public.services (business_id, name, duration_minutes, price_cents, active) values ($1,'תספורת',30,15000,true) returning id", [businessId]);
  return { userId, businessId, resourceId, serviceId: s.id, ctx: { supabase, role: "owner", business: { id: businessId, name, kind: "barber" as OwnerCtx["business"]["kind"], timezone: "Asia/Jerusalem", waitlist_enabled: true, waitlist_auto_offer: true } } };
}

export async function customer(s: Shop, name = "דנה כהן", phone = "+972501234567") {
  return (await sql<{ id: string }>("insert into public.customers (business_id, full_name, phone) values ($1,$2,$3) returning id", [s.businessId, name, phone]))[0].id;
}

export async function appointment(s: Shop, customerId: string, startsAt: string, opts: { status?: string; priceCents?: number } = {}) {
  const price = opts.priceCents ?? 15000;
  return (await sql<{ id: string }>(
    `insert into public.appointments (business_id, resource_id, service_id, customer_id, reference, status, starts_at, ends_at, blocked_until, service_snapshot, price_cents, source)
     values ($1,$2,$3,$4,$5,$6,$7::timestamptz,$7::timestamptz + interval '30 min',$7::timestamptz + interval '30 min',$8,$9,'manual') returning id`,
    [s.businessId, s.resourceId, s.serviceId, customerId, randomUUID().slice(0, 8).toUpperCase(), opts.status ?? "confirmed", startsAt, JSON.stringify({ name: "תספורת", durationMinutes: 30 }), price],
  ))[0].id;
}
