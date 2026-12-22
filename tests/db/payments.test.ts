// Stage 17 on real PostgreSQL, through the app's own functions and roles. The provider is the in-process fake one; everything else is real.
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { addDaysIso } from "@/modules/availability/slots";
import { appointment, customer, shop, sql, withTestDatabase, type Shop } from "./world";

withTestDatabase();
process.env.EMAIL_PROVIDER = "fake";

const day = (n: number) => addDaysIso(new Date().toISOString().slice(0, 10), n);
let a: Shop;
let b: Shop;
let dana: string;
const pay = () => import("@/modules/payments/service");
const sys = () => import("@/modules/payments/system");
const fake = async (ref: string, cents: number) => (await import("@/modules/payments/adapters/fake")).fakePay(ref, cents);
const connect = async (s: Shop) => {
  const p = await pay();
  await p.saveConnection(s.ctx, { provider: "fake", docKind: "receipt", keys: { apiKey: "SECRET-MERCHANT-KEY" } });
  expect(await p.testConnection(s.ctx)).toEqual({ ok: true, message: undefined });
};
const tokenOf = async (appointmentId: string) => (await (await sys()).rpc<{ token: string }>("deposit_open", { p_appointment: appointmentId })).token;
const rowOf = async (id: string) => (await sql<{ status: string; transaction_ref: string | null; document_number: string | null; amount_cents: number }>("select status, transaction_ref, document_number, amount_cents from public.appointment_payments where id=$1", [id]))[0];

beforeAll(async () => {
  a = await shop("עסק א");
  b = await shop("עסק ב");
  dana = await customer(a);
});

describe("connection (PAY-01, PAY-08)", () => {
  it("a provider needs keys; saved keys are encrypted and unreadable to every signed-in user", async () => {
    const p = await pay();
    await expect(p.saveConnection(a.ctx, { provider: "sumit", docKind: "receipt" })).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
    await connect(a);
    const [c] = await sql<{ ciphertext: string }>("select ciphertext from public.payment_credentials where business_id=$1", [a.businessId]);
    expect(c.ciphertext).toMatch(/^v1\./);
    expect(c.ciphertext).not.toContain("SECRET");
    expect((await a.ctx.supabase.from("payment_credentials").select("ciphertext")).error).toBeTruthy();
    expect((await a.ctx.supabase.from("payment_sessions").select("external_token")).error).toBeTruthy();
    expect(JSON.stringify(await p.loadConnection(a.ctx))).not.toMatch(/SECRET|v1\./);
  });
  it("another business sees nothing and changes nothing", async () => {
    const p = await pay();
    expect(await p.loadConnection({ supabase: b.ctx.supabase, business: { id: a.businessId } })).toBeNull();
    await expect(p.saveConnection({ ...b.ctx, business: a.ctx.business }, { provider: "link", url: "https://evil.example/x" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    const appt = await appointment(a, dana, `${day(2)}T08:00:00Z`);
    await expect(p.requestPayment(b.ctx, { appointmentId: appt, method: "cash", amountNis: 1 })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
  it("staff can take a payment but cannot change the connection", async () => {
    const p = await pay();
    await sql("insert into public.business_members (business_id, user_id, role) values ($1,$2,'staff')", [a.businessId, b.userId]);
    await expect(p.saveOptions({ ...b.ctx, business: a.ctx.business }, { sendLink: true, deposit: false, depositNis: 50, autoDocument: true })).rejects.toMatchObject({ code: "FORBIDDEN" });
    const appt = await appointment(a, dana, `${day(2)}T09:00:00Z`);
    expect(await p.requestPayment({ ...b.ctx, business: a.ctx.business }, { appointmentId: appt, method: "cash", amountNis: 150 })).toMatchObject({ status: "paid" });
    await sql("delete from public.business_members where business_id=$1 and user_id=$2", [a.businessId, b.userId]);
  });
});

describe("a payment by link (PAY-02, PAY-03)", () => {
  it("edited amount → page → paid only after the provider confirms, once", async () => {
    const p = await pay();
    const s = await sys();
    const appt = await appointment(a, dana, `${day(2)}T10:00:00Z`, { status: "completed" });
    const r = await p.requestPayment(a.ctx, { appointmentId: appt, method: "link", amountNis: 180.5 });
    expect(r).toMatchObject({ status: "pending", sent: false });
    expect(decodeURIComponent(r.whatsapp!)).toContain("180.50 ₪");
    const token = r.payUrl!.split("/").pop()!;
    const again = await p.requestPayment(a.ctx, { appointmentId: appt, method: "link", amountNis: 180.5 });
    expect(again.id).toBe(r.id);

    const url = await s.openPayment((await s.paymentByToken(token))!);
    expect(url).toContain("/pay/fake");
    expect(await s.openPayment((await s.paymentByToken(token))!)).toBe(url); // a double tap opens one page
    expect(await s.verifyPayment((await s.paymentByToken(token))!, { status: "paid", paid: true })).toBe("pending"); // a forged notice
    await fake(r.id, 100); // the provider confirms another sum
    expect(await s.verifyPayment((await s.paymentByToken(token))!)).toBe("review");
    expect((await rowOf(r.id)).status).toBe("pending");
    await fake(r.id, 18050);
    const ctx = (await s.paymentByToken(token))!;
    expect(await Promise.all([1, 2, 3].map(() => s.verifyPayment(ctx)))).toEqual(["paid", "paid", "paid"]);
    expect(await rowOf(r.id)).toMatchObject({ status: "paid", amount_cents: 18050, document_number: "F-1" });
    expect(await sql("select 1 from public.audit_log where entity_id=$1 and action='payment.settled'", [r.id])).toHaveLength(1);
    await expect(p.requestPayment(a.ctx, { appointmentId: appt, method: "cash", amountNis: 10 })).rejects.toMatchObject({ code: "INVALID_TRANSITION" });
    await expect(p.markPayment(a.ctx, r.id, false)).rejects.toMatchObject({ code: "INVALID_TRANSITION" }); // refunds are made at the provider
  });
  it("one provider reference cannot settle two payments", async () => {
    const p = await pay();
    const s = await sys();
    const ids: string[] = [];
    for (const h of [11, 12]) ids.push((await p.requestPayment(a.ctx, { appointmentId: await appointment(a, dana, `${day(2)}T${h}:00:00Z`), method: "link", amountNis: 150 })).id);
    const settle = (id: string) => s.rpc<string>("payment_settle", { p_payment: id, p_amount_cents: 15000, p_transaction_ref: "REF-1", p_document_number: null, p_document_url: null });
    expect(await settle(ids[0])).toBe("paid");
    expect(await settle(ids[1])).toBe("reference_used");
    expect((await rowOf(ids[1])).status).toBe("pending");
  });
  it("the server-only functions are closed to signed-in users", async () => {
    for (const [fn, args] of [
      ["payment_settle", { p_payment: randomUUID(), p_amount_cents: 1, p_transaction_ref: "x", p_document_number: null, p_document_url: null }],
      ["payment_context", { p_token: null, p_payment: randomUUID() }],
      ["payment_credentials_for", { p_business: a.businessId }],
      ["release_unpaid_deposits", { p_now: new Date().toISOString() }],
    ] as const) expect((await a.ctx.supabase.rpc(fn, args)).error?.code).toBe("42501");
  });
});

describe("paid on the spot (PAY-04) and a fixed link (PAY-05)", () => {
  it("cash is recorded with its document number; a mistake can be taken back before a document exists", async () => {
    const p = await pay();
    const r = await p.requestPayment(a.ctx, { appointmentId: await appointment(a, dana, `${day(2)}T13:00:00Z`), method: "cash", amountNis: 150 });
    expect(r).toMatchObject({ status: "paid", document: { ok: true, number: "F-2" } });
    await expect(p.markPayment(a.ctx, r.id, false)).rejects.toMatchObject({ code: "INVALID_TRANSITION" });
  });
  it("a fixed link is confirmed by the owner in one press, and never by us", async () => {
    const p = await pay();
    const s = await sys();
    await p.saveConnection(b.ctx, { provider: "link", url: "https://www.bitpay.co.il/app/me/ABC" });
    const c = await customer(b);
    const r = await p.requestPayment(b.ctx, { appointmentId: await appointment(b, c, `${day(2)}T08:00:00Z`), method: "link", amountNis: 90 });
    const ctx = (await s.paymentById(r.id))!;
    expect(await s.openPayment(ctx)).toBe("https://www.bitpay.co.il/app/me/ABC");
    expect(await s.verifyPayment(ctx, { paid: true })).toBe("pending");
    expect(await p.markPayment(b.ctx, r.id, true)).toMatchObject({ status: "paid" });
    expect(await p.markPayment(b.ctx, r.id, false)).toMatchObject({ status: "void" });
    await expect(p.saveOptions(b.ctx, { sendLink: true, deposit: true, depositNis: 50, autoDocument: true })).rejects.toMatchObject({ code: "INVALID_TRANSITION" });
  });
});

describe("deposit (PAY-06)", () => {
  const online = async (startsAt: string, status = "confirmed") =>
    (await sql<{ id: string; status: string }>(
      `insert into public.appointments (business_id, resource_id, service_id, customer_id, reference, status, starts_at, ends_at, blocked_until, service_snapshot, price_cents, source)
       values ($1,$2,$3,$4,$5,$6,$7::timestamptz,$7::timestamptz + interval '30 min',$7::timestamptz + interval '30 min','{"name":"תספורת"}',15000,'online') returning id, status`,
      [a.businessId, a.resourceId, a.serviceId, dana, randomUUID().slice(0, 8), status, startsAt],
    ))[0];
  const statusOf = async (id: string) => (await sql<{ status: string }>("select status from public.appointments where id=$1", [id]))[0].status;
  const late = () => new Date(Date.now() + 31 * 60_000).toISOString();

  it("waits for the deposit, is confirmed by it, and the deposit comes off the bill", async () => {
    const p = await pay();
    const s = await sys();
    await p.saveOptions(a.ctx, { sendLink: true, deposit: true, depositNis: 50, autoDocument: true });
    const appt = await online(`${day(3)}T08:00:00Z`);
    expect(appt.status).toBe("pending");
    const token = await tokenOf(appt.id);
    const ctx = (await s.paymentByToken(token))!;
    expect(ctx).toMatchObject({ kind: "deposit", amountCents: 5000 });
    await s.openPayment(ctx);
    await fake(ctx.id, 5000);
    expect(await s.verifyPayment((await s.paymentByToken(token))!)).toBe("paid");
    expect(await statusOf(appt.id)).toBe("confirmed");
    expect((await sql<{ owed: number }>("select private.appointment_balance($1) as owed", [appt.id]))[0].owed).toBe(10000);
  });
  it("a deposit does not skip the owner's approval", async () => {
    const s = await sys();
    const appt = await online(`${day(3)}T09:00:00Z`, "pending");
    const ctx = (await s.paymentByToken(await tokenOf(appt.id)))!;
    await s.openPayment(ctx);
    await fake(ctx.id, 5000);
    await s.verifyPayment((await s.paymentById(ctx.id))!);
    expect(await statusOf(appt.id)).toBe("pending");
    await s.rpc("release_unpaid_deposits", { p_now: late() });
    expect(await statusOf(appt.id)).toBe("pending"); // paid: not released
  });
  it("unpaid: the time is free again; paid late: it returns only if nobody took it", async () => {
    const s = await sys();
    const [x, y] = [await online(`${day(3)}T10:00:00Z`), await online(`${day(3)}T11:00:00Z`)];
    const pays = await Promise.all([x, y].map(async (z) => (await s.paymentByToken(await tokenOf(z.id)))!));
    for (const q of pays) await s.openPayment(q);
    expect(await s.rpc<number>("release_unpaid_deposits", { p_now: new Date().toISOString() })).toBe(0);
    expect(await s.rpc<number>("release_unpaid_deposits", { p_now: late() })).toBe(2);
    expect([await statusOf(x.id), await statusOf(y.id)]).toEqual(["cancelled_by_business", "cancelled_by_business"]);
    await sql("update public.appointments set deposit_due_at = now() - interval '1 minute' where id = any($1)", [[x.id, y.id]]);
    await appointment(a, dana, `${day(3)}T11:00:00Z`); // y's time was sold
    for (const q of pays) {
      await fake(q.id, 5000);
      expect(await s.verifyPayment((await s.paymentById(q.id))!)).toBe("paid");
    }
    expect([await statusOf(x.id), await statusOf(y.id)]).toEqual(["confirmed", "cancelled_by_business"]);
    expect(await sql("select 1 from public.audit_log where entity_id=$1 and action='payment.deposit_late'", [y.id])).toHaveLength(1);
  });
  it("a booking entered by the owner never waits for a deposit", async () => {
    expect(await statusOf(await appointment(a, dana, `${day(3)}T13:00:00Z`))).toBe("confirmed");
    await (await pay()).saveOptions(a.ctx, { sendLink: true, deposit: false, depositNis: 50, autoDocument: true });
  });
});

describe("packages (PAY-07)", () => {
  it("is usable only once paid, and holds under parallel punches", async () => {
    const p = await pay();
    const c = await customer(a, "רוני", "+972502223333");
    const sold = await p.sellPackage(a.ctx, c, { name: "2 טיפולים", uses: 2, priceNis: 250, method: "link" });
    const [g] = await p.customerPackages(a.ctx, c);
    expect(g).toMatchObject({ active: false, used: 0, total: 2 });
    const visits = await Promise.all([14, 15, 16].map((h) => appointment(a, c, `${day(4)}T${h}:00:00Z`)));
    await expect(p.punchPackage(a.ctx, g.id, visits[0])).rejects.toMatchObject({ code: "NOT_FOUND" });
    await p.markPayment(a.ctx, sold.id, true);
    const r = await Promise.allSettled(visits.map((v) => p.punchPackage(a.ctx, g.id, v)));
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(2);
    expect((await p.customerPackages(a.ctx, c))[0].used).toBe(2);
    const twin = await customer(a, "רוני כפול", "+972502223334");
    expect((await a.ctx.supabase.rpc("merge_customers", { p_source_id: c, p_target_id: twin })).error).toBeNull();
    expect((await sql<{ customer_id: string }>("select customer_id from public.appointments where id=$1", [visits[0]]))[0].customer_id).toBe(twin);
    expect(await p.customerPackages(a.ctx, twin)).toHaveLength(1); // a merge must not throw prepaid visits away
    await expect(p.punchPackage(b.ctx, g.id, visits[0])).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});

describe("automatic request after a visit (toggle 1)", () => {
  it("once per finished unpaid visit, and not when it is switched off", async () => {
    const s = await sys();
    const c = await customer(a, "אורי", "+972504445555");
    const start = new Date(Date.now() - 3 * 3600_000).toISOString();
    const appt = await appointment(a, c, start, { status: "completed" });
    const count = async () => (await sql("select 1 from public.appointment_payments where appointment_id=$1", [appt])).length;
    await sql("update public.payment_connections set send_link_on_complete=false where business_id=$1", [a.businessId]);
    await s.runPaymentsJob();
    expect(await count()).toBe(0);
    await sql("update public.payment_connections set send_link_on_complete=true where business_id=$1", [a.businessId]);
    await s.runPaymentsJob();
    await s.runPaymentsJob();
    expect(await count()).toBe(1);
  });
});

describe("support (SUP-01)", () => {
  it("three automatic answers at most, then a person; another business cannot read it", async () => {
    const s = await sys();
    const { data: id, error } = await a.ctx.supabase.rpc("support_ticket", { p_business: a.businessId, p_kind: "bug", p_message: "המפתח לא עובד לי", p_context: { page: "/settings/payments" } });
    expect(error).toBeNull();
    const auto = () => s.rpc<string>("support_auto_reply", { p_ticket: id, p_body: "נסו שוב", p_handoff: false });
    expect([await auto(), await auto(), await auto(), await auto()]).toEqual(["open", "open", "open", "handed_off"]);
    expect((await a.ctx.supabase.from("support_messages").select("author").eq("ticket_id", id)).data).toHaveLength(4);
    expect((await b.ctx.supabase.from("support_messages").select("author").eq("ticket_id", id)).data).toHaveLength(0);
    expect((await b.ctx.supabase.rpc("support_reply", { p_ticket: id, p_action: "solved", p_message: null })).error?.code).toBe("42501");
    expect((await a.ctx.supabase.rpc("admin_support_tickets", {})).error).toBeTruthy();
  });
});

it("the security lint is clean", async () => {
  expect(await sql("select * from private.lint_violations()")).toEqual([]);
});
