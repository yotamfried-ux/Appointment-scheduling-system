import "server-only";
import { call, cents, httpsUrl, list, localPhone, needUrl, obj, shekels, str, type Json } from "@/modules/payments/adapters/http";
import { ProviderError, type PaymentProviderAdapter } from "@/modules/payments/ports";

// Morning (Green Invoice). The payment form issues the document itself; the document IS the proof of payment, so it is read back and must carry our reference in its remarks.
const API = "https://api.greeninvoice.co.il/api/v1";
const TOKEN = "https://api.morning.co/idp/v1/oauth/token";
const RECEIPT = 400;
const INVOICE_RECEIPT = 320;
const PAYMENT_TYPE = { cash: 1, bank_transfer: 4, pos: 3 } as const;
const mark = (id: string) => `tori:${id}`;
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem" }).format(new Date());

export function morningAdapter(k: { apiKeyId: string; secret: string }, docKind: "receipt" | "invoice_receipt", pluginId?: string): PaymentProviderAdapter {
  const type = docKind === "receipt" ? RECEIPT : INVOICE_RECEIPT;
  let bearer: Promise<string> | undefined; // one adapter lives for one request, so the token is fetched at most once per request
  const token = () =>
    (bearer ??= call(TOKEN, { json: { grant_type: "client_credentials", client_id: k.apiKeyId, client_secret: k.secret } }).then((r) => {
      const t = str(obj(r).accessToken) || str(obj(r).access_token);
      if (!t) throw new ProviderError("auth", "Morning דחתה את המפתחות.");
      return t;
    }).catch((e) => {
      throw e instanceof ProviderError && e.code === "rejected" ? new ProviderError("auth", "Morning דחתה את המפתחות.") : e;
    }));
  const api = async (path: string, json?: unknown): Promise<Json> => obj(await call(`${API}${path}`, { json, headers: { Authorization: `Bearer ${await token()}` } }));
  const client = (c: { name: string; phone: string; email?: string | null }) => ({ name: c.name, phone: localPhone(c.phone), emails: c.email ? [c.email] : [], add: true });
  const income = (description: string, amountCents: number) => (type === RECEIPT ? undefined : [{ description, quantity: 1, price: shekels(amountCents), currency: "ILS", vatType: 1 }]);
  const linkOf = async (id: string) => {
    const l = await api(`/documents/${encodeURIComponent(id)}/download/links`).catch(() => ({}) as Json);
    return httpsUrl(l.he) ?? httpsUrl(l.origin);
  };
  return {
    id: "morning",
    async testConnection() {
      await api("/businesses/me");
    },
    async createPaymentLink(p) {
      const d = await api("/payments/form", {
        description: p.description,
        type,
        lang: "he",
        currency: "ILS",
        vatType: 0,
        amount: shekels(p.amountCents),
        maxPayments: 1,
        ...(pluginId ? { pluginId } : {}),
        client: client(p.customer),
        income: income(p.description, p.amountCents),
        remarks: mark(p.bookingId),
        successUrl: p.links.successUrl,
        failureUrl: p.links.cancelUrl,
        notifyUrl: p.links.notifyUrl,
        custom: p.bookingId,
      });
      if (d.errorCode && d.errorCode !== 0) throw new ProviderError("rejected", str(d.errorMessage) || "Morning דחתה את הבקשה.");
      return { paymentUrl: needUrl(d.url) };
    },
    async handleWebhook(payload, known) {
      const ids = [payload.id, payload.documentId, payload.document_id].map(str).filter((x) => /^[\w-]{8,64}$/.test(x));
      const matches = (d: Json) => str(d.remarks).includes(mark(known.bookingId)) && (Number(d.type) === RECEIPT || Number(d.type) === INVOICE_RECEIPT);
      let doc: Json | undefined;
      for (const id of ids.slice(0, 1)) {
        const d = await api(`/documents/${encodeURIComponent(id)}`).catch(() => ({}) as Json);
        if (matches(d)) doc = d;
      }
      if (!doc) {
        const found = await api("/documents/search", { page: 1, pageSize: 50, fromDate: known.createdAt.slice(0, 10), type: [RECEIPT, INVOICE_RECEIPT], sort: "creationDate" });
        for (const row of list(found.items).filter((r) => cents(r.amount) === known.amountCents).slice(0, 8)) {
          const d = str(row.remarks) ? row : await api(`/documents/${encodeURIComponent(str(row.id))}`).catch(() => ({}) as Json);
          if (matches(d)) {
            doc = d;
            break;
          }
        }
      }
      if (!doc) return { bookingId: known.bookingId, paid: false };
      const id = str(doc.id);
      return { bookingId: known.bookingId, paid: true, amountCents: cents(doc.amount), transactionRef: id, invoiceNumber: str(doc.number) || undefined, invoiceUrl: await linkOf(id) };
    },
    async triggerInvoice(p) {
      const d = await api("/documents", {
        description: p.description,
        type,
        lang: "he",
        currency: "ILS",
        vatType: 0,
        date: today(),
        client: client(p.customer),
        income: income(p.description, p.amountCents),
        payment: [{ date: today(), type: PAYMENT_TYPE[p.paymentMethod], price: shekels(p.amountCents), currency: "ILS" }],
        remarks: mark(p.bookingId),
      });
      return { invoiceNumber: str(d.number) || undefined, invoiceUrl: httpsUrl(obj(d.url).he) ?? httpsUrl(obj(d.url).origin) };
    },
  };
}
