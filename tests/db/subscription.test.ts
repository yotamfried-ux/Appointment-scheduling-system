// BIL-13/14 on real PostgreSQL. SUMIT itself is replaced at the network edge by a small in-memory account, so our rules are proven here, not SUMIT's behaviour.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { shop, sql, withTestDatabase, type Shop } from "./world";

withTestDatabase();
Object.assign(process.env, { EMAIL_PROVIDER: "fake", BILLING_PROVIDER: "sumit", SUMIT_COMPANY_ID: "77", SUMIT_API_KEY: "platform-key", APP_URL: "https://tori.example" });

interface Paid { ID: number; CustomerID: number; ValidPayment: boolean; Amount: number; ExternalIdentifier: string }
const account = { payments: [] as Paid[], charges: 0, answer: "ok" as "ok" | "declined" | "rejected" | "silent" | "lost", lastPage: null as null | Record<string, unknown> };
const envelope = (data: unknown, status = 0, message = "") => new Response(JSON.stringify({ Status: status, UserErrorMessage: message, Data: data }), { headers: { "content-type": "application/json" } });
const realFetch = globalThis.fetch;
const add = (ref: string, amount: number, ok = true) => {
  const p = { ID: 1000 + account.payments.length, CustomerID: 555, ValidPayment: ok, Amount: amount, ExternalIdentifier: ref };
  account.payments.push(p);
  return p;
};
globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  if (!url.startsWith("https://api.sumit.co.il")) return realFetch(input, init);
  const b = JSON.parse(String(init?.body));
  if (url.includes("beginredirect")) {
    account.lastPage = b;
    return envelope({ RedirectURL: "https://pay.sumit.co.il/x" });
  }
  if (url.includes("/payments/list")) return envelope({ Payments: account.payments.filter((p) => p.ValidPayment), HasNextPage: false });
  if (url.includes("/payments/get")) return envelope({ Payment: account.payments.find((p) => p.ID === b.PaymentID) ?? {} });
  if (url.includes("/payments/charge")) {
    if (account.answer === "silent") throw new TypeError("network");
    if (account.answer === "rejected") return envelope(null, 1, "הכרטיס פג תוקף");
    account.charges++;
    const p = add(b.ExternalIdentifier, b.Items[0].UnitPrice, account.answer !== "declined");
    if (account.answer === "lost") throw new TypeError("network"); // the money was taken, the answer never came
    return envelope({ Payment: p, DocumentNumber: 42, DocumentDownloadURL: "https://docs.sumit.co.il/42" });
  }
  throw new Error(`unexpected ${url}`);
}) as typeof fetch;
afterAll(() => void (globalThis.fetch = realFetch));

const billing = () => import("@/modules/billing/service");
const sumit = () => import("@/modules/billing/sumit");
const sub = async (s: Shop) => (await sql<{ status: string; plan_id: string; current_period_end: Date; grace_until: Date | null; external_customer_id: string | null; provider: string | null }>("select * from public.subscriptions where business_id=$1", [s.businessId]))[0];
const charges = (s: Shop) => sql<{ id: string; status: string; kind: string; amount_cents: number; attempts: number; period_start: Date; period_end: Date }>("select * from public.billing_charges where business_id=$1 order by created_at", [s.businessId]);
/** Pays the first month through the hosted page. */
async function subscribed(name: string, plan = "starter"): Promise<Shop> {
  const s = await shop(name);
  await sql("update public.subscriptions set trial_ends_at = now() - interval '1 day' where business_id=$1", [s.businessId]);
  await (await billing()).startCheckout(s.ctx, plan, "https://tori.example");
  const [c] = await charges(s);
  add(c.id, c.amount_cents / 100);
  expect(await (await billing()).confirmPayment(s.ctx, c.id, "")).toBe("paid");
  return s;
}
const due = (s: Shop) => sql("update public.subscriptions set current_period_end = now() - interval '1 minute' where business_id=$1", [s.businessId]);

beforeAll(async () => {
  await sql("update public.subscriptions set provider = null where provider = 'sumit'");
});
beforeEach(async () => {
  account.answer = "ok";
  account.charges = 0;
  await sql("update public.subscriptions set cancel_at_period_end = true where provider = 'sumit'"); // businesses of earlier tests are not collected again
});

describe("the first payment (BIL-13)", () => {
  it("opening the page or coming back changes nothing; SUMIT's confirmation does, once, and keeps the rest of the trial", async () => {
    const s = await shop("מנוי ראשון");
    const b = await billing();
    const before = await sub(s);
    expect(await b.startCheckout(s.ctx, "pro", "https://tori.example")).toEqual({ kind: "redirect", url: "https://pay.sumit.co.il/x" });
    const [c] = await charges(s);
    expect(account.lastPage).toMatchObject({ ExternalIdentifier: c.id, PreventSavingPaymentMethod: false, RedirectURL: `https://tori.example/settings/billing?checkout=return&charge=${c.id}` });
    expect(await b.confirmPayment(s.ctx, c.id, "999999")).toBe("open");
    expect((await sub(s)).status).toBe("trialing");

    add(c.id, c.amount_cents / 100);
    expect(await Promise.all([1, 2, 3].map(() => b.confirmPayment(s.ctx, c.id, "")))).toEqual(["paid", "paid", "paid"]);
    const after = await sub(s);
    expect(after).toMatchObject({ status: "active", plan_id: "pro", external_customer_id: "555", provider: "sumit" });
    const [trial] = await sql<{ ok: boolean }>("select $1::timestamptz = (select date_trunc('milliseconds', trial_ends_at + interval '1 month') from public.subscriptions where business_id=$2) ok", [after.current_period_end, s.businessId]);
    expect(trial.ok).toBe(true);
    expect(before.status).toBe("trialing");
    expect((await b.billingView(s.ctx)).charges).toHaveLength(1);
  });
  it("a wrong sum or another business's charge never activates", async () => {
    const s = await shop("סכום שגוי");
    const other = await shop("זר");
    const b = await billing();
    await b.startCheckout(s.ctx, "pro", "");
    const [c] = await charges(s);
    await expect(b.confirmPayment(other.ctx, c.id, "")).rejects.toMatchObject({ code: "NOT_FOUND" });
    add(c.id, 1);
    expect(await b.confirmPayment(s.ctx, c.id, "")).toBe("mismatch");
    expect((await sub(s)).status).toBe("trialing");
  });
  it("signed-in users cannot call the money functions or read another business's charges", async () => {
    const s = await subscribed("סגור");
    const other = await shop("סקרן");
    for (const [fn, args] of [["billing_charge_settle", { p_id: s.businessId, p_outcome: "paid", p_cents: 1, p_ref: "x", p_customer: null, p_document_number: null, p_document_url: null }], ["billing_renewal_reserve", { p_now: new Date().toISOString() }], ["billing_owner_change", { p_business: s.businessId, p_cancel: true }]] as const)
      expect((await s.ctx.supabase.rpc(fn, args)).error?.code).toBe("42501");
    expect((await other.ctx.supabase.from("billing_charges").select("id").eq("business_id", s.businessId)).data).toEqual([]);
    expect((await s.ctx.supabase.from("billing_charges").select("transaction_ref")).error).toBeTruthy();
  });
});

describe("the monthly renewal (BIL-13, BIL-14)", () => {
  it("is collected once for a period, even when several jobs run together", async () => {
    const s = await subscribed("חידוש");
    await due(s);
    const { runBillingJob } = await sumit();
    await Promise.all([runBillingJob(), runBillingJob(), runBillingJob()]);
    await runBillingJob();
    expect(account.charges).toBe(1);
    const renewal = (await charges(s)).filter((c) => c.kind === "renewal");
    expect(renewal).toHaveLength(1);
    expect(renewal[0]).toMatchObject({ status: "paid", amount_cents: 7900 });
    expect(await sub(s)).toMatchObject({ status: "active", current_period_end: renewal[0].period_end });
  });
  it("a refused card opens seven days of grace, is tried once a day, and a success closes it", async () => {
    const s = await subscribed("סירוב");
    await due(s);
    const { runBillingJob } = await sumit();
    account.answer = "declined";
    expect(await runBillingJob()).toMatchObject({ refused: 1 });
    expect(await sub(s)).toMatchObject({ status: "past_due", grace_until: expect.any(Date) });
    expect(await runBillingJob()).toMatchObject({ refused: 0, renewed: 0 }); // not again on the same day
    account.answer = "rejected";
    expect(await runBillingJob(new Date(Date.now() + 25 * 3600_000))).toMatchObject({ refused: 1 });
    account.answer = "ok";
    expect(await runBillingJob(new Date(Date.now() + 50 * 3600_000))).toMatchObject({ renewed: 1 });
    expect(await sub(s)).toMatchObject({ status: "active", grace_until: null });
  });
  it("after the grace is over nothing more is charged", async () => {
    const s = await subscribed("סוף חסד");
    await due(s);
    account.answer = "declined";
    const { runBillingJob } = await sumit();
    await runBillingJob();
    account.answer = "ok";
    expect(await runBillingJob(new Date(Date.now() + 8 * 86_400_000))).toMatchObject({ renewed: 0 });
  });
  it("no answer is never charged again; if the money was taken, reading SUMIT finds it", async () => {
    const s = await subscribed("אין תשובה");
    await due(s);
    const { runBillingJob } = await sumit();
    account.answer = "lost";
    expect(await runBillingJob()).toMatchObject({ uncertain: 1 });
    expect((await sub(s)).status).toBe("active"); // the business is not punished for our doubt
    account.answer = "ok";
    await runBillingJob(new Date(Date.now() + 30 * 3600_000));
    expect(account.charges).toBe(1);
    expect((await charges(s)).filter((c) => c.kind === "renewal")).toMatchObject([{ status: "paid", attempts: 1 }]);

    const t = await subscribed("שקט");
    await due(t);
    account.answer = "silent";
    account.charges = 0;
    await runBillingJob();
    account.answer = "ok";
    await runBillingJob(new Date(Date.now() + 30 * 3600_000));
    expect(account.charges).toBe(0);
    expect((await charges(t)).filter((c) => c.kind === "renewal")).toMatchObject([{ status: "uncertain" }]);
  });
});

describe("the owner is in control", () => {
  it("cancel keeps what was paid for and stops the collection; it can be taken back", async () => {
    const s = await subscribed("ביטול");
    const b = await billing();
    await b.setRenewal(s.ctx, false);
    expect((await b.billingView(s.ctx)).state).toBe("active");
    await expect(b.startCheckout(s.ctx, "pro", "")).rejects.toMatchObject({ code: "INVALID_TRANSITION" });
    await b.setRenewal(s.ctx, true);
    expect((await sub(s)).status).toBe("active");
    await b.setRenewal(s.ctx, false);
    await due(s);
    expect(await (await sumit()).runBillingJob()).toMatchObject({ renewed: 0 });
    expect((await b.billingView(s.ctx)).state).toBe("degraded");
    await expect(b.setRenewal(s.ctx, true)).rejects.toMatchObject({ code: "INVALID_TRANSITION" });
  });
  it("a dearer plan costs the difference now; a cheaper one waits for the renewal", async () => {
    const s = await subscribed("שדרוג");
    const b = await billing();
    expect(await b.startCheckout(s.ctx, "pro", "")).toMatchObject({ kind: "changed" });
    const up = (await charges(s)).find((c) => c.kind === "upgrade")!;
    expect(up.status).toBe("paid");
    expect(up.amount_cents).toBeGreaterThan(6500);
    expect(up.amount_cents).toBeLessThanOrEqual(7000);
    const paidUntil = (await sub(s)).current_period_end;
    expect(await b.startCheckout(s.ctx, "starter", "")).toMatchObject({ kind: "changed" });
    expect(await sub(s)).toMatchObject({ plan_id: "pro", current_period_end: paidUntil });
    expect((await b.billingView(s.ctx)).nextPlanId).toBe("starter");
    await due(s);
    await (await sumit()).runBillingJob();
    expect(await sub(s)).toMatchObject({ plan_id: "starter" });
    expect((await charges(s)).find((c) => c.kind === "renewal")).toMatchObject({ amount_cents: 7900 });
  });
  it("a refused upgrade changes nothing", async () => {
    const s = await subscribed("שדרוג שנדחה");
    account.answer = "declined";
    await (await billing()).startCheckout(s.ctx, "pro", "");
    expect(await sub(s)).toMatchObject({ plan_id: "starter", status: "active" });
  });
});
