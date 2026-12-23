import "server-only";
import { call, cents, httpsUrl, list, needUrl, obj, shekels, str, type Json } from "@/modules/payments/adapters/http";
import { ProviderError, type KnownPayment, type PaymentProviderAdapter, type WebhookResult } from "@/modules/payments/ports";

// SUMIT (OfficeGuy) + uPay. Endpoints: app.sumit.co.il/developers/api. The hosted page is `beginredirect`; the customer returns with OG-PaymentID, which only tells us
// which payment to READ. It counts only if SUMIT says it is valid and it carries our own ExternalIdentifier.
const BASE = "https://api.sumit.co.il";
const DAY = 86_400_000;

export interface SumitKeys {
  companyId: string;
  apiKey: string;
}

export async function sumitCall(keys: SumitKeys, path: string, body: Json): Promise<Json> {
  const r = obj(await call(`${BASE}${path}`, { json: { Credentials: { CompanyID: Number(keys.companyId), APIKey: keys.apiKey }, ...body } }));
  if (r.Status !== 0 && r.Status !== "Success" && r.Status !== "0") {
    const said = str(r.UserErrorMessage) || "SUMIT דחתה את הבקשה.";
    throw new ProviderError(/credential|api ?key|company|מפתח|הרשא/i.test(`${said} ${str(r.TechnicalErrorDetails)}`) ? "auth" : "rejected", said);
  }
  return obj(r.Data);
}

export const readSumitPayment = (p: Json) => ({
  id: str(p.ID),
  customerId: str(p.CustomerID),
  valid: p.ValidPayment === true,
  amountCents: cents(p.Amount),
  external: str(p.ExternalIdentifier),
  documentId: str(p.DocumentID),
});

/** The valid payment that carries `external`, read from SUMIT itself: by the id from the return address, otherwise from the list of recent payments. */
export async function findSumitPayment(keys: SumitKeys, external: string, hintId: string, since: string) {
  if (/^\d{1,18}$/.test(hintId)) {
    const p = readSumitPayment(obj((await sumitCall(keys, "/billing/payments/get/", { PaymentID: Number(hintId) })).Payment));
    if (p.valid && p.external === external) return p;
  }
  const from = new Date(new Date(since).getTime() - DAY).toISOString();
  for (let page = 0, start = 0; page < 5; page++) {
    const d = await sumitCall(keys, "/billing/payments/list/", { Date_From: from, Date_To: new Date(Date.now() + DAY).toISOString(), Valid: true, StartIndex: start });
    const rows = list(d.Payments);
    const hit = rows.map(readSumitPayment).find((p) => p.valid && p.external === external);
    if (hit) return hit;
    if (d.HasNextPage !== true || rows.length === 0) break;
    start += rows.length;
  }
  return null;
}

export function sumitAdapter(keys: SumitKeys, docKind: "receipt" | "invoice_receipt"): PaymentProviderAdapter {
  return {
    id: "sumit",
    async testConnection() {
      const now = Date.now();
      await sumitCall(keys, "/billing/payments/list/", { Date_From: new Date(now - DAY).toISOString(), Date_To: new Date(now).toISOString() });
    },
    async createPaymentLink({ bookingId, amountCents, description, customer, links }) {
      const d = await sumitCall(keys, "/billing/payments/beginredirect/", {
        Customer: { Name: customer.name, Phone: customer.phone, EmailAddress: customer.email ?? undefined },
        Items: [{ Item: { Name: description }, Quantity: 1, UnitPrice: shekels(amountCents), Currency: "ILS", Description: description }],
        VATIncluded: true,
        RedirectURL: links.successUrl,
        CancelRedirectURL: links.cancelUrl,
        MaximumPayments: 1,
        PreventSavingPaymentMethod: true,
        ExternalIdentifier: bookingId,
        DocumentDescription: description,
      });
      return { paymentUrl: needUrl(d.RedirectURL) };
    },
    async handleWebhook(payload, known: KnownPayment): Promise<WebhookResult> {
      const p = await findSumitPayment(keys, known.bookingId, str(payload["OG-PaymentID"]), known.createdAt);
      if (!p) return { bookingId: known.bookingId, paid: false };
      const doc = p.documentId && p.documentId !== "0" ? obj((await sumitCall(keys, "/accounting/documents/getdetails/", { DocumentID: Number(p.documentId) }).catch(() => ({})))) : {};
      const details = obj(doc.Document);
      return { bookingId: known.bookingId, paid: true, amountCents: p.amountCents, transactionRef: p.id, invoiceNumber: str(details.Number) || str(doc.DocumentNumber) || undefined, invoiceUrl: httpsUrl(doc.DocumentDownloadURL) };
    },
    async triggerInvoice({ amountCents, description, paymentMethod, customer }) {
      const amount = shekels(amountCents);
      const how = paymentMethod === "cash" ? { Details_Cash: {} } : paymentMethod === "bank_transfer" ? { Details_BankTransfer: {} } : { Details_Other: { Type: "מסוף אשראי", Description: "מסוף אשראי של העסק" } };
      const d = await sumitCall(keys, "/accounting/documents/create/", {
        Details: { Type: docKind === "receipt" ? 2 : 1, Customer: { Name: customer.name, Phone: customer.phone, EmailAddress: customer.email ?? undefined }, SendByEmail: customer.email ? { EmailAddress: customer.email, Original: true } : undefined, Description: description },
        Items: [{ Item: { Name: description }, Quantity: 1, UnitPrice: amount, TotalPrice: amount }],
        Payments: [{ Amount: amount, ...how }],
        VATIncluded: true,
      });
      return { invoiceNumber: str(d.DocumentNumber) || undefined, invoiceUrl: httpsUrl(d.DocumentDownloadURL) };
    },
  };
}
