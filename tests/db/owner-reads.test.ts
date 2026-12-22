// Regression: after the move to Cloud SQL the hand-written query builder silently dropped every joined table, so the owner's
// agenda had no customer names, the waitlist read failed and the exports broke. These run the app's own services on real PostgreSQL.
import { beforeAll, describe, expect, it } from "vitest";
import { appointment, customer, shop, sql, withTestDatabase, type Shop } from "./world";

let s: Shop;
let other: Shop;
withTestDatabase();

beforeAll(async () => {
  s = await shop();
  other = await shop("עסק אחר");
  const c = await customer(s);
  await appointment(s, c, "2027-01-05T08:00:00Z");
  await appointment(s, c, "2027-01-05T09:00:00Z", { status: "pending" });
  await appointment(other, await customer(other, "לקוח זר", "+972509999999"), "2027-01-05T08:00:00Z");
  await sql("insert into public.waitlist_entries (business_id, service_id, customer_id, on_date) values ($1,$2,$3,'2027-01-06')", [s.businessId, s.serviceId, c]);
});

describe("owner reads on real PostgreSQL", () => {
  it("agenda shows the customer, the service and the waitlist", async () => {
    const { agenda } = await import("@/modules/booking/owner/service");
    const a = await agenda(s.ctx, "2027-01-05");
    expect(a.appointments.map((x) => [x.customer, x.phone, x.start])).toEqual([["דנה כהן", "+972501234567", 600], ["דנה כהן", "+972501234567", 660]]);
    expect(a.inbox).toHaveLength(1);
    expect(a.waitlist).toMatchObject([{ customer: "דנה כהן", service: "תספורת", date: "2027-01-06", offer: null }]);
  });

  it("the appointment export contains the customer and only this business", async () => {
    const { exportAppointments } = await import("@/modules/reports/service");
    const text = await new Response((await exportAppointments(s.ctx, "2027-01-01", "2027-01-31")).body).text();
    expect(text).toContain("דנה כהן");
    expect(text).not.toContain("לקוח זר");
    expect(text.trim().split("\n")).toHaveLength(3);
  });

  it("the customer export works", async () => {
    const { exportCustomersXlsx } = (await import("@/modules/reports/service")) as unknown as { exportCustomersXlsx: (c: Shop["ctx"]) => Promise<{ body: Uint8Array }> };
    expect((await exportCustomersXlsx(s.ctx)).body.length).toBeGreaterThan(100);
  });

  it("joined reads, nested filters, dates and errors behave as the callers were written for", async () => {
    const db = s.ctx.db;
    const m = await db.from("business_members").select("role, businesses!inner(id, name, created_at)").eq("user_id", s.userId).order("businesses(created_at)").limit(1);
    expect(m.error).toBeNull();
    expect(m.data).toMatchObject([{ role: "owner", businesses: { id: s.businessId } }]);
    const page = await db.from("appointments").select("id, starts_at").eq("business_id", s.businessId).or("starts_at.gt.2027-01-05T08:00:00.000Z,and(starts_at.eq.2027-01-05T08:00:00.000Z,id.gt.ffffffff-ffff-ffff-ffff-ffffffffffff)");
    expect(page.error).toBeNull();
    expect((page.data as { starts_at: string }[]).map((x) => x.starts_at)).toEqual(["2027-01-05T09:00:00.000Z"]);
    const w = await db.from("waitlist_entries").select("on_date").eq("business_id", s.businessId);
    expect(w.data).toEqual([{ on_date: "2027-01-06" }]);
    const bad = await db.from("appointments").select("id, no_such_table(id)");
    expect(bad.error?.message).toMatch(/no_such_table/);
  });

  it("every function that returns one table row is known to the client", async () => {
    const { SINGLE_ROW_RPCS } = await import("@/lib/db/pg-client");
    const rows = await sql<{ proname: string }>("select p.proname from pg_proc p join pg_type t on t.oid = p.prorettype where p.pronamespace = 'public'::regnamespace and not p.proretset and t.typtype = 'c'");
    expect([...new Set(rows.map((r) => r.proname))].sort()).toEqual([...SINGLE_ROW_RPCS].sort());
  });

  it("reads of the tables that grow look membership up once per statement, not once per row", async () => {
    const slow = await sql<{ t: string }>(`select polrelid::regclass::text as t from pg_policy where polcmd = 'r' and pg_get_expr(polqual, polrelid) like '%is_member%'
      and polrelid::regclass::text in ('appointments','customers','notification_log','waitlist_entries','waitlist_offers','appointment_payments','customer_packages','audit_log')`);
    expect(slow).toEqual([]);
  });

  it("a message meant for the platform's administrators is not shown to the business it is about", async () => {
    for (const [type, r] of [["owner_trial_ending", "owner"], ["admin_business_registered", "admin"]]) await sql("insert into public.notification_log (business_id, type, recipient, digest_date) values ($1,$2,$3,current_date)", [s.businessId, type, r]);
    const mine = await s.ctx.db.from("notification_log").select("recipient").eq("business_id", s.businessId);
    expect(mine.error).toBeNull();
    expect(mine.data!.map((x: { recipient: string }) => x.recipient)).toEqual(["owner"]);
    expect((await other.ctx.db.from("notification_log").select("recipient").eq("business_id", s.businessId)).data).toEqual([]);
  });

  it("row level security applies inside a join", async () => {
    const r = await s.ctx.db.from("appointments").select("id, customers(full_name)");
    expect(JSON.stringify(r.data)).not.toContain("לקוח זר");
  });
});
