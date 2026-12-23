import "server-only";
import { call, cents, httpsUrl, localPhone, needUrl, obj, shekels, str, type Json } from "@/modules/payments/adapters/http";
import { ProviderError, type PaymentProviderAdapter } from "@/modules/payments/ports";

// iCount API v3. The IPN is unsigned and names a document; the document is read back and must contain our reference, which travels in the sale's description.
const API = "https://api.icount.co.il/api/v3.php";
const shortRef = (id: string) => `T-${id.replace(/-/g, "").slice(0, 16)}`;

export function icountAdapter(k: { token: string; paypageId: string }, docKind: "receipt" | "invoice_receipt"): PaymentProviderAdapter {
  const api = async (path: string, json: Json = {}): Promise<Json> => {
    const r = obj(await call(`${API}${path}`, { json, headers: { Authorization: `Bearer ${k.token}` } }));
    if (r.status !== true && r.status !== "true" && r.status !== 1) {
      const why = str(r.reason);
      throw new ProviderError(/auth|token|login|sid|permission/i.test(why) ? "auth" : "rejected", str(r.error_description) || why || "iCount דחתה את הבקשה.");
    }
    return r;
  };
  return {
    id: "icount",
    async testConnection() {
      await api("/app/info");
    },
    async createPaymentLink(p) {
      const d = await api("/paypage/generate_sale", {
        paypage_id: Number(k.paypageId),
        sum: shekels(p.amountCents),
        description: `${p.description} (${shortRef(p.bookingId)})`,
        currency_code: "ILS",
        page_lang: "he",
        client_name: p.customer.name,
        phone: localPhone(p.customer.phone),
        email: p.customer.email ?? undefined,
        success_url: p.links.successUrl,
        failure_url: p.links.cancelUrl,
        cancel_url: p.links.cancelUrl,
        ipn_url: p.links.notifyUrl,
        custom: p.bookingId,
      });
      return { paymentUrl: needUrl(d.sale_url), ref: str(d.sale_uniqid) || undefined };
    },
    async handleWebhook(payload, known) {
      const docnum = str(payload.docnum);
      const doctype = str(payload.doctype);
      const no = { bookingId: known.bookingId, paid: false as const };
      if (!/^\d{1,12}$/.test(docnum) || !["invrec", "receipt"].includes(doctype)) return no; // without the notification there is no documented way to look a sale up
      const r = await api("/doc/info", { doctype, docnum: Number(docnum), get_items: true, get_pdf_url: true });
      const doc = Object.keys(obj(r.doc)).length ? obj(r.doc) : obj(r.doc_info);
      if (!JSON.stringify(doc).includes(shortRef(known.bookingId))) return no;
      return { bookingId: known.bookingId, paid: true, amountCents: cents(doc.totalwithvat ?? doc.total_with_vat ?? doc.totalpaid ?? doc.total), transactionRef: `${doctype}:${docnum}`, invoiceNumber: docnum, invoiceUrl: httpsUrl(r.pdf_url) ?? httpsUrl(doc.pdf_url) ?? httpsUrl(doc.doc_url) };
    },
    async triggerInvoice(p) {
      const sum = shekels(p.amountCents);
      const date = new Date().toISOString().slice(0, 10);
      if (p.paymentMethod === "pos") throw new ProviderError("unsupported", "iCount דורשת פרטי כרטיס למסמך על תשלום במסוף. מפיקים אותו בלוח הבקרה של iCount.");
      const d = await api("/doc/create", {
        doctype: docKind === "receipt" ? "receipt" : "invrec",
        client_name: p.customer.name,
        email: p.customer.email ?? undefined,
        client_phone: localPhone(p.customer.phone),
        currency_code: "ILS",
        lang: "he",
        send_email: p.customer.email ? 1 : 0,
        ...(docKind === "receipt" ? {} : { items: [{ description: p.description, unitprice_incvat: sum, quantity: 1 }] }),
        hwc: p.description,
        ...(p.paymentMethod === "cash" ? { cash: { sum } } : { banktransfer: { sum, date, account: "" } }),
      });
      return { invoiceNumber: str(d.docnum) || str(d.doc_number) || undefined, invoiceUrl: httpsUrl(d.doc_url) ?? httpsUrl(d.pdf_link) };
    },
  };
}
