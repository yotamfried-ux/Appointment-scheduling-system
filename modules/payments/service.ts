import "server-only";
import type { z } from "zod";
import { fail } from "@/lib/api/http";
import type { OwnerCtx } from "@/modules/booking/owner/service";
import { sealCredentials } from "@/modules/payments/crypto";
import { adapterFor } from "@/modules/payments/factory";
import { paymentText, waLink } from "@/modules/payments/message";
import { ProviderError } from "@/modules/payments/ports";
import type { ConnectionInput, OptionsInput, PackageSellBody, PaymentRequestBody } from "@/modules/payments/schema";
import { issueDocument, linksFor, messageOf, paymentById, rpc, sendPaymentMessage } from "@/modules/payments/system";
import { whatsappReady } from "@/modules/payments/whatsapp";
import { isProductionLike } from "@/lib/env";

// What the business owner does. Each change runs as the signed-in user through a database function that checks the role; only then does the server act for them.
export interface ConnectionView {
  provider: string;
  status: "untested" | "ok" | "failed";
  testedAt: string | null;
  docKind: "receipt" | "invoice_receipt";
  url: string | null;
  sendLink: boolean;
  deposit: boolean;
  depositNis: number;
  autoDocument: boolean;
}
type DbError = { code?: string; message?: string };

function mapError(e: DbError) {
  const m = e.message ?? "";
  if (e.code === "42501") return fail("FORBIDDEN", "אין לכם הרשאה לפעולה הזו.");
  if (m.includes("already_paid")) return fail("INVALID_TRANSITION", "התור כבר מסומן כשולם.");
  if (m.includes("not_connected")) return fail("INVALID_TRANSITION", "יש לחבר אמצעי תשלום בהגדרות לפני ששולחים קישור.");
  if (m.includes("deposit_needs_provider")) return fail("INVALID_TRANSITION", "מקדמה דורשת חיבור פעיל לספק סליקה. קישור קבוע לא יודע לדווח שהתשלום התקבל.");
  if (m.includes("credentials_required")) return fail("VALIDATION_FAILED", "יש להזין את המפתחות של הספק.");
  if (m.includes("package_empty")) return fail("INVALID_TRANSITION", "לא נשארו כניסות בחבילה.");
  if (m.includes("not_found")) return fail("NOT_FOUND", "לא נמצא.");
  if (m.includes("invalid_transition")) return fail("INVALID_TRANSITION", "אי אפשר לבצע את הפעולה במצב הנוכחי.");
  if (e.code === "23514") return fail("VALIDATION_FAILED", "הבקשה אינה תקינה.");
  return new Error(`payments rpc failed: ${e.code ?? "unknown"}`);
}
async function own<T>(ctx: OwnerCtx, name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await ctx.supabase.rpc(name, args);
  if (error) throw mapError(error as DbError);
  return data as T;
}

export async function loadConnection(ctx: Pick<OwnerCtx, "supabase"> & { business: { id: string } }): Promise<ConnectionView | null> {
  const { data, error } = await ctx.supabase.from("payment_connections").select("provider, status, tested_at, settings, send_link_on_complete, deposit_enabled, deposit_cents, auto_document").eq("business_id", ctx.business.id).maybeSingle();
  if (error) throw new Error("payment connection read failed");
  if (!data) return null;
  const c = data as { provider: string; status: ConnectionView["status"]; tested_at: string | null; settings: { url?: string; docKind?: string }; send_link_on_complete: boolean; deposit_enabled: boolean; deposit_cents: number; auto_document: boolean };
  return { provider: c.provider, status: c.status, testedAt: c.tested_at, docKind: c.settings.docKind === "invoice_receipt" ? "invoice_receipt" : "receipt", url: c.settings.url ?? null, sendLink: c.send_link_on_complete, deposit: c.deposit_enabled, depositNis: c.deposit_cents / 100, autoDocument: c.auto_document };
}

export async function saveConnection(ctx: OwnerCtx, input: ConnectionInput): Promise<ConnectionView> {
  if (input.provider === "fake" && isProductionLike()) throw fail("VALIDATION_FAILED", "ספק לא נתמך.");
  const settings = input.provider === "link" ? { url: input.url } : { docKind: input.docKind };
  const keys = input.provider === "link" ? undefined : input.keys;
  const sealed = keys ? sealCredentials(ctx.business.id, input.provider, Object.fromEntries(Object.entries(keys).filter(([, v]) => v !== undefined)) as Record<string, string>) : null;
  await own(ctx, "payment_connection_save", { p_business: ctx.business.id, p_provider: input.provider, p_settings: settings, p_ciphertext: sealed });
  return (await loadConnection(ctx))!;
}

export async function testConnection(ctx: OwnerCtx): Promise<{ ok: boolean; message?: string }> {
  if (ctx.role !== "owner" && ctx.role !== "admin") throw fail("FORBIDDEN", "אין לכם הרשאה לפעולה הזו.");
  const c = await rpc<{ provider: string; settings: Record<string, unknown>; ciphertext: string | null } | null>("payment_credentials_for", { p_business: ctx.business.id });
  if (!c) throw fail("INVALID_TRANSITION", "עוד לא נשמר חיבור.");
  if (c.provider === "link") return { ok: true };
  let message: string | undefined;
  try {
    await adapterFor(ctx.business.id, c.provider, c.ciphertext, c.settings).testConnection(linksFor("connection-test"));
  } catch (e) {
    message = e instanceof ProviderError ? e.message : "החיבור לא נבדק. נסו שוב בעוד רגע.";
    if (e instanceof ProviderError && e.code === "unavailable") return { ok: false, message }; // the provider is down: that says nothing about the keys
  }
  await rpc("payment_connection_tested", { p_business: ctx.business.id, p_provider: c.provider, p_ok: !message });
  return { ok: !message, message };
}

export async function saveOptions(ctx: OwnerCtx, o: z.infer<typeof OptionsInput>): Promise<ConnectionView> {
  await own(ctx, "payment_options_save", { p_business: ctx.business.id, p_send_link: o.sendLink, p_deposit: o.deposit, p_deposit_cents: Math.round(o.depositNis * 100), p_auto_document: o.autoDocument });
  return (await loadConnection(ctx))!;
}
export const removeConnection = (ctx: OwnerCtx) => own<void>(ctx, "payment_connection_remove", { p_business: ctx.business.id });

export interface PaymentResult {
  id: string;
  status: "pending" | "paid" | "void";
  /** Sent by WhatsApp from Tori's number. When false, `whatsapp` opens the same text in the owner's own WhatsApp. */
  sent?: boolean;
  whatsapp?: string;
  payUrl?: string;
  document?: { ok: boolean; number?: string; url?: string; message?: string };
}
type Made = { id: string; token: string; status: "pending" | "paid" };

async function deliver(made: Made): Promise<PaymentResult> {
  const p = await paymentById(made.id);
  if (!p) throw new Error("payment vanished");
  if (made.status === "paid") return { id: p.id, status: "paid", ...(p.connection?.autoDocument && p.provider !== "link" ? { document: await issueDocument(p.id) } : {}) };
  const m = messageOf(p);
  const sent = whatsappReady(p.kind) ? await sendPaymentMessage(p) : false;
  return { id: p.id, status: "pending", sent, payUrl: m.url, whatsapp: waLink(p.customer.phone, paymentText(m)) };
}

export const requestPayment = async (ctx: OwnerCtx, b: z.infer<typeof PaymentRequestBody>): Promise<PaymentResult> =>
  deliver(await own<Made>(ctx, "payment_request", { p_appointment: b.appointmentId, p_method: b.method, p_amount_cents: Math.round(b.amountNis * 100) }));

export const markPayment = (ctx: OwnerCtx, id: string, paid: boolean) => own<{ id: string; status: "paid" | "void" }>(ctx, "payment_mark", { p_payment: id, p_paid: paid });

/** Try the document again after a failure. The visibility check runs as the user. */
export async function retryDocument(ctx: OwnerCtx, id: string) {
  const { data } = await ctx.supabase.from("appointment_payments").select("id").eq("id", id).eq("business_id", ctx.business.id).maybeSingle();
  if (!data) throw fail("NOT_FOUND", "לא נמצא.");
  return issueDocument(id);
}

export const sellPackage = async (ctx: OwnerCtx, customerId: string, b: z.infer<typeof PackageSellBody>): Promise<PaymentResult> =>
  deliver(await own<Made>(ctx, "package_sell", { p_customer: customerId, p_name: b.name, p_uses: b.uses, p_price_cents: Math.round(b.priceNis * 100), p_method: b.method }));

export const punchPackage = (ctx: OwnerCtx, packageId: string, appointmentId: string) => own<{ left: number }>(ctx, "package_punch", { p_package: packageId, p_appointment: appointmentId });

export interface PackageView {
  id: string;
  name: string;
  total: number;
  used: number;
  active: boolean;
  priceCents: number;
}
export async function customerPackages(ctx: OwnerCtx, customerId: string): Promise<PackageView[]> {
  const { data, error } = await ctx.supabase.from("customer_packages").select("id, name, total_uses, used, active, price_cents").eq("business_id", ctx.business.id).eq("customer_id", customerId).order("created_at", { ascending: false }).limit(20);
  if (error) throw new Error("packages read failed");
  return (data as { id: string; name: string; total_uses: number; used: number; active: boolean; price_cents: number }[]).map((g) => ({ id: g.id, name: g.name, total: g.total_uses, used: g.used, active: g.active, priceCents: g.price_cents }));
}
