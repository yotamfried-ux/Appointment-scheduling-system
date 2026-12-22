import "server-only";
import { call, cents, list, localPhone, needUrl, obj, shekels, str, type Json } from "@/modules/payments/adapters/http";
import { ProviderError, type PaymentProviderAdapter } from "@/modules/payments/ports";

// Grow (Meshulam), official "light server" API: form posts, server side only. Every page has a processId + processToken that must not reach the customer; the callback is
// unsigned, so the payment is read back with getPaymentProcessInfo and only then approved.
const PAID = "2"; // statusCode of a completed transaction
const clean = (s: string) => s.replace(/[^\p{L}\p{N} .,]/gu, " ").replace(/\s+/g, " ").trim();
const fullName = (s: string) => {
  const n = clean(s);
  return n.includes(" ") ? n : `${n || "לקוח"} לקוח`; // Grow requires a first and a last name
};

export function growAdapter(k: { userId: string; pageCode: string; apiKey?: string }, sandbox: boolean): PaymentProviderAdapter {
  const base = `https://${sandbox ? "sandbox" : "secure"}.meshulam.co.il/api/light/server/1.0`;
  const post = async (path: string, form: Record<string, string>): Promise<Json> => {
    const r = obj(await call(`${base}/${path}/`, { form: { pageCode: k.pageCode, userId: k.userId, ...(k.apiKey ? { apiKey: k.apiKey } : {}), ...form } }));
    if (str(r.status) !== "1") {
      const err = obj(r.err);
      throw new ProviderError("rejected", str(err.message) || str(r.err) || "Grow דחתה את הבקשה.");
    }
    return obj(r.data);
  };
  const open = (p: Parameters<PaymentProviderAdapter["createPaymentLink"]>[0]) =>
    post("createPaymentProcess", {
      chargeType: "1",
      sum: shekels(p.amountCents).toFixed(2),
      description: clean(p.description),
      successUrl: p.links.successUrl,
      cancelUrl: p.links.cancelUrl,
      notifyUrl: p.links.notifyUrl,
      invoiceNotifyUrl: p.links.documentUrl,
      "pageField[fullName]": fullName(p.customer.name),
      "pageField[phone]": localPhone(p.customer.phone),
      ...(p.customer.email ? { "pageField[email]": p.customer.email } : {}),
      cField1: p.bookingId,
    });
  return {
    id: "grow",
    // Grow has no "who am I" call: opening a page that nobody pays is its lightest proof that the keys work.
    async testConnection(links) {
      const d = await open({ bookingId: "connection-test", amountCents: 100, description: "בדיקת חיבור", customer: { name: "בדיקת חיבור", phone: "0500000000" }, links });
      needUrl(d.url);
    },
    async createPaymentLink(p) {
      const d = await open(p);
      return { paymentUrl: needUrl(d.url), ref: str(d.processId), token: str(d.processToken) };
    },
    async handleWebhook(_payload, known) {
      for (const s of known.sessions) {
        if (!s.ref || !s.token) continue;
        const d = await post("getPaymentProcessInfo", { processId: s.ref, processToken: s.token });
        const tx = list(d.transactions).find((t) => str(t.statusCode) === PAID);
        if (!tx) continue;
        const approve = ["transactionId", "transactionToken", "transactionTypeId", "paymentType", "sum", "firstPaymentSum", "periodicalPaymentSum", "paymentsNum", "allPaymentsNum", "paymentDate", "asmachta", "description", "fullName", "payerPhone", "payerEmail"];
        // acknowledges receipt; by Grow's documentation the payment stands whether or not this call succeeds
        await post("approveTransaction", { processId: s.ref, processToken: s.token, ...Object.fromEntries(approve.map((f) => [f, str(tx[f])])) }).catch(() => undefined);
        return { bookingId: known.bookingId, paid: true, amountCents: cents(tx.sum), transactionRef: str(tx.transactionId) || str(tx.asmachta) };
      }
      return { bookingId: known.bookingId, paid: false };
    },
    async triggerInvoice() {
      throw new ProviderError("unsupported", "Grow אינה מפיקה דרך ה-API מסמך על תשלום במזומן, בהעברה או במסוף. מפיקים אותו בלוח הבקרה של Grow.");
    },
  };
}
