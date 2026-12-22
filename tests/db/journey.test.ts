// The whole business life on real PostgreSQL, through the app's own service functions: sign up a business, take a booking, run the day, send the mails, report.
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { createPgClient } from "@/lib/db/pg-client";
import { LEGAL } from "@/lib/legal/config";
import type { OwnerCtx } from "@/modules/booking/owner/service";
import { addDaysIso } from "@/modules/availability/slots";
import { sql, withTestDatabase } from "./world";

withTestDatabase();
process.env.EMAIL_PROVIDER = "fake";
process.env.BOOKING_TOKEN_SECRET = "db-test-booking-token-secret-0123456789abcdef";

const userId = randomUUID();
const HOURS = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, open: true, windows: [{ from: "09:00", to: "18:00" }] }));
const date = addDaysIso(new Date().toISOString().slice(0, 10), 5);
const TERMS = { terms: LEGAL.terms.version, privacy: LEGAL.privacy.version };
let ctx: OwnerCtx;
let slug: string;
const supabase = createPgClient("public", { session: { userId, jwt: { sub: userId, aal: "aal1" } } });

beforeAll(async () => {
  await sql("insert into public.app_users (id, tenant_id, firebase_uid, email, email_confirmed_at) values ($1,'t',$2,'owner-journey@example.com',now())", [userId, userId]);
});

describe("business journey on real PostgreSQL", () => {
  it("creates and publishes a business with services and hours", async () => {
    const t = await import("@/modules/tenancy/service");
    const r = await t.createBusiness(supabase, { name: "מספרת המסע", kind: "barber", phone: "+972501112233", ownerName: "יעל לוי", services: [{ name: "תספורת", durationMinutes: 30, priceNis: 90 }], hours: HOURS } as unknown as Parameters<typeof t.createBusiness>[1]);
    expect(r).toMatchObject({ ok: true });
    if (!r.ok) return;
    await t.publishBusiness(supabase, r.value.id);
    slug = r.value.slug;
    ctx = { supabase, role: "owner", business: { id: r.value.id, name: r.value.name, kind: "barber" as OwnerCtx["business"]["kind"], timezone: "Asia/Jerusalem", waitlist_enabled: true, waitlist_auto_offer: true } };
  });

  it("replaces weekly hours, for the business and for one person", async () => {
    const a = await import("@/modules/availability/repo");
    const { setStaffHours } = await import("@/modules/team/repo");
    expect(await a.replaceWeeklyHours(supabase, ctx.business.id, HOURS)).toEqual({ ok: true });
    const now = await a.loadAvailability(supabase, ctx.business.id);
    expect(now.rules).toHaveLength(7);
    expect(await setStaffHours(supabase, now.resourceId!, HOURS)).toEqual({ ok: true });
  });

  it("a customer books a free time once; the same time cannot be sold twice", async () => {
    const p = await import("@/modules/booking/public/service");
    const { enforce } = await import("@/modules/booking/public/rate-limit");
    await enforce([{ scope: "t", value: randomUUID(), windowSeconds: 60, max: 2 }]);
    const r = await p.resolveCatalog(slug);
    if (r.kind !== "ok") throw new Error(r.kind);
    const service = r.catalog.services[0];
    const { slots } = await p.computeSlots(r.catalog, service.id, date);
    expect(slots.map((x) => x.time)).toContain("10:00");
    const input = { serviceId: service.id, date, time: "10:00", customer: { fullName: "נועה בר", phone: "0521234567", email: "noa@example.com" }, intake: {}, acceptedTerms: TERMS } as unknown as Parameters<typeof p.createBooking>[1];
    const b = await p.createBooking(r.catalog, input, randomUUID());
    expect(b.booking).toMatchObject({ date, time: "10:00" });
    await expect(p.createBooking(r.catalog, { ...input, customer: { ...input.customer, fullName: "אחר", phone: "0529999999", email: "x@example.com" } }, randomUUID())).rejects.toMatchObject({ code: "SLOT_TAKEN" });
    const w = await import("@/modules/waitlist/public");
    expect(await w.joinWaitlist(r.catalog, { serviceId: service.id, date, customer: { fullName: "ממתינה", phone: "0523334444", email: "w@example.com" }, acceptedTerms: TERMS } as unknown as Parameters<typeof w.joinWaitlist>[1], randomUUID())).toMatchObject({ replay: false });
  });

  it("the owner sees it, runs it and reads the numbers", async () => {
    const o = await import("@/modules/booking/owner/service");
    const day = await o.agenda(ctx, date, undefined, { from: date, to: addDaysIso(date, 6) });
    expect(day.appointments).toMatchObject([{ customer: "נועה בר", start: 600 }]);
    expect(day.waitlist).toMatchObject([{ customer: "ממתינה" }]);
    expect(day.rangeDays).toHaveLength(7);
    const c = await import("@/modules/customers/service");
    const list = await c.listCustomers(ctx, {});
    expect(list.total).toBe(2);
    expect((await c.customerDetail(ctx, list.items.find((x) => x.fullName === "נועה בר")!.id)).appointments).toHaveLength(1);
    const { report } = await import("@/modules/reports/service");
    expect(await report(ctx, date, date)).toMatchObject({ timezone: "Asia/Jerusalem" });
    const { billingView } = await import("@/modules/billing/service");
    expect(await billingView(ctx)).toMatchObject({ state: "trial", planId: "pro", plans: [{ id: "starter" }, { id: "pro" }] });
  });

  it("queues and sends the messages; jobs and housekeeping run as the service role", async () => {
    const n = await import("@/modules/notifications/service");
    const first = await n.processOutbox({ maxEvents: 100, maxSends: 50 });
    expect(first.events).toBeGreaterThan(0);
    expect(first.sent).toBeGreaterThan(0);
    expect((await n.runReminders(new Date(`${addDaysIso(date, -1)}T12:00:00Z`))).queued).toBeGreaterThanOrEqual(1);
    const { systemDb } = await import("@/platform/system-db");
    const db = systemDb();
    const at = new Date().toISOString();
    for (const [fn, args] of [["job_begin", { p_job: "maintenance", p_key: "t" }], ["maintenance_run", { p_now: at }], ["purge_deleted_businesses", { p_now: at }], ["retention_anonymize", { p_now: at }], ["waitlist_sweep", { p_now: at }], ["job_status", undefined], ["job_finish", { p_job: "maintenance", p_key: "t", p_error: null }]] as const) {
      const r = await db.rpc(fn, args);
      expect([fn, r.error]).toEqual([fn, null]);
    }
  });

  it("the platform admin area works, and only for a platform admin", async () => {
    const a = await import("@/modules/admin/service");
    expect(await a.isPlatformAdmin(supabase)).toBe(false);
    await expect(a.getDashboardMetrics(supabase)).rejects.toThrow();
    await sql("insert into public.platform_admins (user_id) values ($1)", [userId]);
    expect(await a.isPlatformAdmin(supabase)).toBe(true);
    await a.getDashboardMetrics(supabase);
    expect((await a.listBusinesses(supabase)).some((b) => b.slug === slug)).toBe(true);
    await a.getSystemErrors(supabase);
    await sql("delete from public.platform_admins where user_id = $1", [userId]);
  });
});
