import "server-only";
import { fail } from "@/lib/api/http";
import { appUrl, emailProvider, platformAdminEmail } from "@/modules/notifications/config";
import { httpsUrl, needUrl, obj, shekels, str } from "@/modules/payments/adapters/http";
import { findSumitPayment, readSumitPayment, sumitCall, type SumitKeys } from "@/modules/payments/adapters/sumit";
import { ProviderError } from "@/modules/payments/ports";
import { rpc } from "@/modules/payments/system";

// BIL-13/14: the subscription a business pays us, through the platform's own SUMIT account. The first month is paid on SUMIT's hosted page, which keeps the card at SUMIT;
// we hold only their customer number. Later months are charged by that number. Every charge is reserved in the database first and carries our id, so any doubt is settled by reading.
export interface BillingCharge {
  id: string;
  businessId: string;
  businessName: string;
  kind: "checkout" | "renewal" | "upgrade";
  status: "open" | "charging" | "paid" | "failed" | "uncertain";
  planId: string;
  planName: string;
  amountCents: number;
  createdAt: string;
  attempts: number;
  customerId: string | null;
  periodEnd: string;
}
export type ChargeOutcome = "paid" | "failed" | "uncertain" | "mismatch" | "missing" | "open";

export function platformSumitKeys(): SumitKeys {
  const companyId = process.env.SUMIT_COMPANY_ID?.trim();
  const apiKey = process.env.SUMIT_API_KEY?.trim();
  if (!companyId || !/^\d+$/.test(companyId) || !apiKey) throw new Error("SUMIT_COMPANY_ID and SUMIT_API_KEY are required for BILLING_PROVIDER=sumit");
  return { companyId, apiKey };
}

const item = (c: BillingCharge) => `מנוי תורי · ${c.planName}`;

export async function openSubscriptionPage(businessId: string, planId: string, email?: string): Promise<string> {
  const c = await rpc<BillingCharge>("billing_checkout_open", { p_business: businessId, p_plan: planId });
  const back = `${appUrl()}/settings/billing`;
  try {
    const d = await sumitCall(platformSumitKeys(), "/billing/payments/beginredirect/", {
      Customer: { Name: c.businessName, EmailAddress: email, ExternalIdentifier: businessId, SearchMode: "ExternalIdentifier" },
      Items: [{ Item: { Name: item(c) }, Quantity: 1, UnitPrice: shekels(c.amountCents), Currency: "ILS", Description: item(c) }],
      VATIncluded: true,
      RedirectURL: `${back}?checkout=return&charge=${c.id}`,
      CancelRedirectURL: back,
      MaximumPayments: 1,
      PreventSavingPaymentMethod: false, // the card stays at SUMIT, for the next months
      ExternalIdentifier: c.id,
      DocumentDescription: item(c),
    });
    return needUrl(d.RedirectURL);
  } catch (e) {
    console.error(JSON.stringify({ level: "error", msg: "subscription page not opened", reason: e instanceof ProviderError ? e.code : "unknown" }));
    throw fail("UNAVAILABLE", "דף התשלום אינו זמין כרגע. נסו שוב בעוד רגע.");
  }
}

async function settle(c: BillingCharge, outcome: "paid" | "failed" | "uncertain", p?: { amountCents: number; id: string; customerId: string; documentNumber?: string; documentUrl?: string }): Promise<ChargeOutcome> {
  const r = await rpc<ChargeOutcome>("billing_charge_settle", { p_id: c.id, p_outcome: outcome, p_cents: p?.amountCents ?? null, p_ref: p?.id || null, p_customer: p?.customerId || null, p_document_number: p?.documentNumber ?? null, p_document_url: p?.documentUrl ?? null });
  if (r === "mismatch" || (r === "uncertain" && c.status !== "uncertain")) await alertOwner(c, r); // once: not again on every pass of the job
  return r;
}

/** Money whose fate we do not know is a person's job, not a retry's (BIL-14). */
async function alertOwner(c: BillingCharge, why: string) {
  console.error(JSON.stringify({ level: "error", msg: "subscription charge needs a person", charge: c.id, kind: c.kind, why }));
  const text = `חיוב מנוי דורש בדיקה ידנית ב-SUMIT.\nעסק: ${c.businessName}\nסכום: ${c.amountCents / 100} ₪\nמזהה חיוב (ExternalIdentifier): ${c.id}\nמצב: ${why}\nההנחיות: docs/runbooks/billing.md`;
  await emailProvider()
    .send({ to: platformAdminEmail(), subject: "חיוב מנוי דורש בדיקה", text, html: `<div dir="rtl">${text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/\n/g, "<br>")}</div>`, idempotencyKey: `charge-${c.id}-${c.attempts}-${why}`, attempt: 1 })
    .catch(() => undefined);
}

/** Read the truth from SUMIT. Finding nothing changes nothing. */
export async function checkCharge(c: BillingCharge, paymentHint = ""): Promise<ChargeOutcome> {
  if (c.status === "paid") return "paid";
  const p = await findSumitPayment(platformSumitKeys(), c.id, paymentHint, c.createdAt);
  if (p) return settle(c, "paid", p);
  return c.status === "charging" ? settle(c, "uncertain") : c.status;
}

/** The owner is back from the hosted page. The address names a charge; it must be theirs, and SUMIT must confirm it. */
export async function confirmCheckout(businessId: string, chargeId: string, paymentHint: string): Promise<ChargeOutcome> {
  const c = await rpc<BillingCharge | null>("billing_charge_json", { p_id: chargeId });
  if (!c || c.businessId !== businessId) throw fail("NOT_FOUND", "לא נמצא.");
  return checkCharge(c, paymentHint);
}

/** Charges the card SUMIT keeps. Only a clear "no" is a failure; silence, a timeout or a strange answer is "uncertain". */
export async function chargeSaved(c: BillingCharge): Promise<ChargeOutcome> {
  if (!c.customerId) return settle(c, "failed");
  let data;
  try {
    data = await sumitCall(platformSumitKeys(), "/billing/payments/charge/", {
      Customer: { ID: Number(c.customerId) },
      Items: [{ Item: { Name: item(c) }, Quantity: 1, UnitPrice: shekels(c.amountCents), Currency: "ILS", Description: item(c) }],
      VATIncluded: true,
      ExternalIdentifier: c.id,
      DocumentDescription: item(c),
    });
  } catch (e) {
    // "auth" is our own key being wrong: nothing was charged, and the business is not to blame. It stays reserved and a person is told.
    return settle(c, e instanceof ProviderError && e.code === "rejected" ? "failed" : "uncertain");
  }
  const p = readSumitPayment(obj(data.Payment));
  if (!p.id) return settle(c, "uncertain");
  if (!p.valid) return settle(c, "failed");
  return settle(c, "paid", { ...p, customerId: p.customerId || c.customerId, documentNumber: str(data.DocumentNumber) || undefined, documentUrl: httpsUrl(data.DocumentDownloadURL) });
}

export async function changePlan(businessId: string, planId: string): Promise<{ scheduled: true } | { outcome: ChargeOutcome }> {
  const r = await rpc<BillingCharge | { scheduled: true }>("billing_plan_change", { p_business: businessId, p_plan: planId, p_now: new Date().toISOString() });
  return "scheduled" in r ? r : { outcome: await chargeSaved(r) };
}

/** Every few minutes: read what is unanswered, then collect what is due. */
export async function runBillingJob(now = new Date()): Promise<{ read: number; renewed: number; refused: number; uncertain: number }> {
  const out = { read: 0, renewed: 0, refused: 0, uncertain: 0 };
  if (process.env.BILLING_PROVIDER !== "sumit") return out;
  for (const c of await rpc<BillingCharge[]>("billing_charges_to_check", { p_now: now.toISOString() })) {
    out.read++;
    await checkCharge(c).catch(() => undefined); // SUMIT is down: the next run asks again
  }
  for (let i = 0; i < 25; i++) {
    const c = await rpc<BillingCharge | null>("billing_renewal_reserve", { p_now: now.toISOString() });
    if (!c) break;
    const r = await chargeSaved(c);
    if (r === "paid") out.renewed++;
    else if (r === "failed") out.refused++;
    else out.uncertain++;
  }
  return out;
}
