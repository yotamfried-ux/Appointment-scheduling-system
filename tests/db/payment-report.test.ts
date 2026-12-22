// PAY-09 on real PostgreSQL, through the app's own functions and roles: what came in, what is still unpaid, who owes it.
import { beforeAll, describe, expect, it } from "vitest";
import { addDaysIso } from "@/modules/availability/slots";
import { zonedParts } from "@/platform/clock";
import { appointment, customer, shop, sql, withTestDatabase, type Shop } from "./world";

withTestDatabase();
const today = zonedParts(new Date(), "Asia/Jerusalem").date;
const day = (n: number) => addDaysIso(today, n);
const at = (n: number, h = 10) => `${day(n)}T${String(h).padStart(2, "0")}:00:00Z`;
const report = async (s: Shop, from = day(-30), to = day(0)) => (await import("@/modules/reports/service")).paymentReport(s.ctx, from, to);
const pay = (s: Shop, o: { appt?: string; pkg?: string; kind?: string; method?: string; status?: string; cents: number; on?: number; sent?: boolean }) =>
  sql(
    `insert into public.appointment_payments (business_id, appointment_id, package_id, kind, method, amount_cents, description, status, paid_at, created_at, sent_at)
     values ($1,$2,$3,$4,$5,$6,'טיפול',$7,case when $7='paid' then $8::timestamptz end,$8::timestamptz,case when $9 then $8::timestamptz end)`,
    [s.businessId, o.appt ?? null, o.pkg ?? null, o.kind ?? "balance", o.method ?? "cash", o.cents, o.status ?? "paid", at(o.on ?? -5), o.sent ?? false],
  );

describe("payments in the reports (PAY-09)", () => {
  let a: Shop;
  let b: Shop;
  let dana: string;
  let yossi: string;
  beforeAll(async () => {
    a = await shop("עסק א");
    b = await shop("עסק ב");
    dana = await customer(a);
    yossi = await customer(a, "יוסי לוי", "+972501234568");
  });

  it("a business that never recorded a payment is not told that everyone owes it money", async () => {
    await appointment(a, dana, at(-20, 6), { status: "completed" });
    expect(await report(a)).toEqual({ since: null, receivedCents: 0, unpaidCents: 0, unpaidVisits: 0, unpaidCustomers: 0, customers: [] });
  });

  it("counts money that came in, and only visits that ended and still owe", async () => {
    const settled = await appointment(a, dana, at(-10), { status: "completed" });
    await pay(a, { appt: settled, cents: 18000, on: -10 }); // 150 and a tip of 30; the first payment ever: tracking starts here
    const deposit = await appointment(a, dana, at(-9), { status: "completed" });
    await pay(a, { appt: deposit, kind: "deposit", method: "link", cents: 5000, on: -9 });
    const discounted = await appointment(a, dana, at(-8), { status: "completed" });
    await pay(a, { appt: discounted, cents: 10000, on: -8 }); // the owner agreed on less: settled, no debt
    const asked = await appointment(a, yossi, at(-7), { status: "completed" });
    await pay(a, { appt: asked, method: "link", status: "pending", cents: 15000, on: -7, sent: true });
    await appointment(a, yossi, at(-6)); // ended, nobody marked it completed
    await appointment(a, yossi, at(-5), { status: "no_show" });
    await appointment(a, yossi, at(-4), { status: "cancelled_by_customer" });
    await appointment(a, yossi, at(-3), { status: "completed", priceCents: 0 });
    await appointment(a, yossi, at(3)); // still ahead
    const [pkg] = await sql<{ id: string }>("insert into public.customer_packages (business_id, customer_id, name, total_uses, used, price_cents, active) values ($1,$2,'10',10,1,100000,true) returning id", [a.businessId, dana]);
    await pay(a, { pkg: pkg.id, kind: "package", cents: 100000 });
    const punched = await appointment(a, dana, at(-2), { status: "completed" });
    await pay(a, { appt: punched, pkg: pkg.id, method: "package", cents: 15000, on: -2 }); // a punch is not money

    const r = await report(a);
    expect(r).toMatchObject({ since: day(-10), receivedCents: 18000 + 5000 + 10000 + 100000, unpaidCents: 10000 + 15000 + 15000, unpaidVisits: 3, unpaidCustomers: 2 });
    expect(r.customers.map((c) => [c.name, c.cents, c.visits.map((v) => [v.date, v.cents, v.sent])])).toEqual([
      ["יוסי לוי", 30000, [[day(-7), 15000, true], [day(-6), 15000, false]]],
      ["דנה כהן", 10000, [[day(-9), 10000, false]]],
    ]);

    // the same rule as the agenda's own "owed", visit by visit
    const { moneyOf } = await import("@/modules/booking/owner/service");
    const { data } = await a.ctx.supabase.from("appointments").select("id, status, price_cents, appointment_payments(id, kind, method, status, amount_cents, sent_at, transaction_ref, document_number, document_url, document_status)").eq("business_id", a.businessId).eq("status", "completed").gte("starts_at", at(-10, 0));
    const owed = (data as (Parameters<typeof moneyOf>[0] & { id: string })[]).map((x) => [x.id, moneyOf(x).owedCents] as const).filter(([, c]) => c > 0);
    const seen = new Map(r.customers.flatMap((c) => c.visits.map((v) => [v.id, v.cents] as const)));
    expect(owed.length).toBe(2);
    for (const [id, cents] of owed) expect(seen.get(id)).toBe(cents);
  });

  it("follows the chosen dates", async () => {
    expect(await report(a, day(-9), day(-8))).toMatchObject({ receivedCents: 15000, unpaidCents: 10000, unpaidVisits: 1 });
    await expect(report(a, day(0), day(-1))).rejects.toBeTruthy();
  });

  it("another business sees nothing", async () => {
    await expect(report({ ...b, ctx: { ...b.ctx, business: a.ctx.business } })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await report(b)).toMatchObject({ since: null, customers: [] });
  });
});
