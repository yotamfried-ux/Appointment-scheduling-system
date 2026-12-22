import "server-only";
import { httpsUrl, str } from "@/modules/payments/adapters/http";
import { adapterFor } from "@/modules/payments/factory";
import { sendWhatsapp } from "@/modules/payments/whatsapp";
import { ProviderError, type CounterMethod, type Links, type Payer, type PaymentSession } from "@/modules/payments/ports";
import type { MessageParts } from "@/modules/payments/message";
import { appUrl } from "@/modules/notifications/config";
import { systemDb } from "@/platform/system-db";

// The server's side of a customer payment: open the provider's page, check with the provider, record the result. Runs as tori_service; every call starts from an unguessable
// token or from an id the database already authorised.
export interface PaymentContext {
  id: string;
  token: string;
  businessId: string;
  kind: MessageParts["kind"];
  method: string;
  provider: string | null;
  amountCents: number;
  description: string;
  status: "pending" | "paid" | "void";
  sessions: PaymentSession[];
  createdAt: string;
  documentUrl: string | null;
  documentNumber: string | null;
  documentStatus: string;
  businessName: string;
  businessSlug: string;
  timezone: string;
  startsAt: string | null;
  appointmentStatus: string | null;
  depositDueAt: string | null;
  serviceName: string | null;
  customer: Payer;
  connection: { provider: string; status: string; settings: Record<string, unknown>; autoDocument: boolean } | null;
  ciphertext: string | null;
}

export async function rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await systemDb().rpc(name, args);
  if (error) throw new Error(`${name} failed`);
  return data as T;
}

export const paymentByToken = (token: string) => rpc<PaymentContext | null>("payment_context", { p_token: token, p_payment: null });
export const paymentById = (id: string) => rpc<PaymentContext | null>("payment_context", { p_token: null, p_payment: id });

export const payUrl = (token: string) => `${appUrl()}/pay/${token}`;
export const linksFor = (token: string): Links => ({ successUrl: `${payUrl(token)}/done`, cancelUrl: payUrl(token), notifyUrl: `${appUrl()}/api/webhooks/payments/${token}`, documentUrl: `${appUrl()}/api/webhooks/payments/${token}/document` });

const adapter = (p: PaymentContext) => adapterFor(p.businessId, p.provider ?? "", p.ciphertext, p.connection?.provider === p.provider ? p.connection.settings : {});
const REUSE_MS = 15 * 60_000;

/** Where to send the customer's browser. A page opened in the last quarter of an hour is reused, so a double tap does not open two. */
export async function openPayment(p: PaymentContext): Promise<string> {
  if (p.status !== "pending" || p.method !== "link") throw new ProviderError("rejected", "הבקשה כבר אינה פעילה.");
  if (p.provider === "link") {
    const url = p.connection?.provider === "link" ? httpsUrl(p.connection.settings.url) : undefined;
    if (!url) throw new ProviderError("rejected", "קישור התשלום אינו פעיל.");
    return url;
  }
  const last = p.sessions[0];
  if (last && Date.now() - Date.parse(last.createdAt) < REUSE_MS) return last.url;
  const s = await adapter(p).createPaymentLink({ bookingId: p.id, amountCents: p.amountCents, description: p.description, customer: p.customer, links: linksFor(p.token) });
  const saved = await rpc<boolean>("payment_session", { p_payment: p.id, p_ref: s.ref ?? null, p_token: s.token ?? null, p_url: s.paymentUrl });
  if (!saved) throw new ProviderError("rejected", "הבקשה כבר אינה פעילה.");
  return s.paymentUrl;
}

/** Ask the provider whether this was paid and record the answer. The incoming payload is only a hint (PAY-03). */
export async function verifyPayment(p: PaymentContext, payload: Record<string, unknown> = {}): Promise<"paid" | "pending" | "void" | "review"> {
  if (p.status === "paid") return "paid";
  if (p.method !== "link" || !p.provider || p.provider === "link" || p.sessions.length === 0) return p.status;
  const r = await adapter(p).handleWebhook(payload, { bookingId: p.id, amountCents: p.amountCents, createdAt: p.createdAt, sessions: p.sessions });
  if (!r.paid) return p.status;
  const outcome = await rpc<string>("payment_settle", { p_payment: p.id, p_amount_cents: Number.isFinite(r.amountCents) ? r.amountCents : -1, p_transaction_ref: r.transactionRef, p_document_number: r.invoiceNumber ?? null, p_document_url: r.invoiceUrl ?? null });
  if (outcome === "paid" || outcome === "already") return "paid";
  console.warn(JSON.stringify({ level: "warn", msg: "payment not settled", payment: p.id, outcome }));
  return "review";
}

/** A receipt for money taken at the counter. The payment stands whatever happens here; the owner sees that the document failed and why. */
export async function issueDocument(id: string): Promise<{ ok: boolean; number?: string; url?: string; message?: string }> {
  const p = await paymentById(id);
  if (!p || p.status !== "paid" || !["cash", "bank_transfer", "pos"].includes(p.method)) return { ok: false };
  if (p.documentStatus === "issued") return { ok: true, number: p.documentNumber ?? undefined, url: p.documentUrl ?? undefined };
  if (!p.provider || p.provider === "link" || !p.connection || p.connection.status !== "ok") return { ok: false };
  try {
    const d = await adapter(p).triggerInvoice({ bookingId: p.id, amountCents: p.amountCents, description: p.description, paymentMethod: p.method as CounterMethod, customer: p.customer });
    await rpc("payment_document", { p_payment: id, p_number: d.invoiceNumber ?? null, p_url: d.invoiceUrl ?? null, p_ok: true });
    return { ok: true, number: d.invoiceNumber, url: d.invoiceUrl };
  } catch (e) {
    await rpc("payment_document", { p_payment: id, p_number: null, p_url: null, p_ok: false });
    return { ok: false, message: e instanceof ProviderError ? (e.code === "unavailable" ? `${e.message} בדקו אצל הספק אם המסמך הופק לפני שמפיקים שוב.` : e.message) : "המסמך לא הופק." };
  }
}

export const messageOf = (p: PaymentContext): MessageParts => ({ kind: p.kind, customer: p.customer.name, business: p.businessName, amountCents: p.amountCents, url: payUrl(p.token) });

export async function sendPaymentMessage(p: PaymentContext): Promise<boolean> {
  if (p.status !== "pending" || !p.customer.phone) return false;
  const sent = await sendWhatsapp(p.customer.phone, messageOf(p));
  if (sent) await rpc("payment_sent", { p_payment: p.id, p_via: "whatsapp" });
  return sent;
}

/** The deposit link by WhatsApp, right after an online booking. The same link is on the screen and in the e-mail, so a failure here is not an error. */
export async function sendDepositMessage(appointmentId: string): Promise<void> {
  const d = await rpc<{ id: string } | null>("deposit_open", { p_appointment: appointmentId }).catch(() => null);
  const p = d ? await paymentById(d.id).catch(() => null) : null;
  if (p) await sendPaymentMessage(p).catch(() => false);
}

/** The provider's document notice (Grow sends it separately). Accepted only for the exact transaction we already confirmed, named by an id the customer never sees. */
export async function recordDocument(p: PaymentContext, body: unknown): Promise<void> {
  const rows = (Array.isArray(body) ? body : [body]) as Record<string, unknown>[];
  for (const r of rows.slice(0, 5)) {
    const ref = str(r?.processId);
    if (!ref || !p.sessions.some((s) => s.ref === ref)) continue;
    const number = str(r.invoiceNumber).slice(0, 60);
    if (number) await rpc("payment_document", { p_payment: p.id, p_number: number, p_url: httpsUrl(r.invoiceUrl) ?? null, p_ok: true });
  }
}

/** Every few minutes: catch payments whose notice never arrived, free times whose deposit was not paid, and ask for payment on visits that ended. */
export async function runPaymentsJob(now = new Date()): Promise<{ checked: number; paid: number; released: number; requested: number; sent: number }> {
  const out = { checked: 0, paid: 0, released: 0, requested: 0, sent: 0 };
  for (const id of await rpc<string[]>("payments_to_check", { p_now: now.toISOString() })) {
    const p = await paymentById(id);
    if (!p) continue;
    out.checked++;
    const r = await verifyPayment(p).catch(() => "pending"); // one provider being down must not stop the others
    if (r === "paid") out.paid++;
  }
  out.released = await rpc<number>("release_unpaid_deposits", { p_now: now.toISOString() });
  for (const id of await rpc<string[]>("payment_requests_due", { p_now: now.toISOString() })) {
    out.requested++;
    const p = await paymentById(id);
    if (p && (await sendPaymentMessage(p))) out.sent++;
  }
  return out;
}
