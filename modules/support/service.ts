import "server-only";
import type { z } from "zod";
import { fail } from "@/lib/api/http";
import type { OwnerCtx } from "@/modules/booking/owner/service";
import { emailProvider, appUrl, platformAdminEmail } from "@/modules/notifications/config";
import { rpc } from "@/modules/payments/system";
import { ruleAgent, type SupportAgent } from "@/modules/support/agent";
import type { SupportReplyBody, SupportTicket, SupportTicketBody } from "@/modules/support/schema";

const MAX_AUTO = 3;
export const HANDOFF = "אני תשובה אוטומטית, ולא הצלחתי לפתור את זה. העברתי את הפנייה לטיפול אישי של בעל המערכת, עם כל מה שכתבתם ומה שכבר ניסינו. אין צורך להסביר שוב. התשובה תגיע במייל או כאן, במסך העזרה.";
const KIND = { bug: "תקלה", support: "עזרה", feature_request: "הצעה לשיפור", feedback: "משוב" } as const;

const load = (id: string) => rpc<SupportTicket>("support_ticket_json", { p_ticket: id });

function mapError(e: { code?: string; message?: string }) {
  if (e.code === "42501") return fail("NOT_FOUND", "לא נמצא.");
  if (e.message?.includes("rate_limited")) return fail("RATE_LIMITED", "נשלחו הרבה פניות בשעה האחרונה. נסו שוב מאוחר יותר.");
  if (e.message?.includes("invalid_transition")) return fail("INVALID_TRANSITION", "הפנייה כבר נסגרה.");
  return new Error(`support rpc failed: ${e.code ?? "unknown"}`);
}

export async function openTicket(ctx: OwnerCtx, body: z.infer<typeof SupportTicketBody>, agent: SupportAgent = ruleAgent): Promise<SupportTicket> {
  const { data: conn } = await ctx.supabase.from("payment_connections").select("provider").eq("business_id", ctx.business.id).maybeSingle();
  const context = { ...body.context, provider: (conn as { provider?: string } | null)?.provider ?? "none" };
  const { data, error } = await ctx.supabase.rpc("support_ticket", { p_business: ctx.business.id, p_kind: body.kind, p_message: body.message, p_context: context });
  if (error) throw mapError(error);
  const id = data as string;
  if (body.kind === "bug" || body.kind === "support") return answer(id, agent);
  return load(id);
}

/** One automatic answer, or an honest handoff. The database holds the ceiling as well. */
async function answer(id: string, agent: SupportAgent): Promise<SupportTicket> {
  const t = await load(id);
  if (t.status !== "open") return t;
  const text = t.autoReplies < MAX_AUTO - 1 ? await agent.answer(t).catch(() => null) : null; // the last of the three is kept for saying honestly that a person takes over
  await rpc("support_auto_reply", { p_ticket: id, p_body: text ?? HANDOFF, p_handoff: text === null });
  return load(id);
}

export async function replyTicket(ctx: OwnerCtx, id: string, body: z.infer<typeof SupportReplyBody>, agent: SupportAgent = ruleAgent): Promise<SupportTicket> {
  const { error } = await ctx.supabase.rpc("support_reply", { p_ticket: id, p_action: body.action, p_message: body.message ?? null });
  if (error) throw mapError(error);
  return body.action === "message" ? answer(id, agent) : load(id);
}

export async function myTickets(ctx: OwnerCtx): Promise<SupportTicket[]> {
  const { data } = await ctx.supabase.from("support_tickets").select("id").eq("business_id", ctx.business.id).order("created_at", { ascending: false }).limit(5);
  return Promise.all(((data ?? []) as { id: string }[]).map((t) => load(t.id)));
}

export const needsPerson = (t: SupportTicket) => t.status === "handed_off";

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** Everything the platform owner needs, so that nobody has to explain twice (spec §8.2). The portal shows the same, so a failed e-mail loses nothing. */
export async function mailTicket(t: SupportTicket, replyTo: string | null): Promise<void> {
  const tried = t.messages.filter((m) => m.author === "auto" && m.body !== HANDOFF).map((m) => m.body);
  const lines: [string, string][] = [
    ["עסק", t.businessName],
    ["לחזור אל", replyTo ?? "לא ידוע"],
    ["הפנייה", t.messages.filter((m) => m.author === "user").map((m) => m.body).join("\n")],
    ["מה כבר נוסה", tried.length ? tried.join("\n") : "דבר"],
    ["פרטים טכניים", Object.entries(t.context).map(([k, v]) => `${k}: ${v}`).join(" · ") || "אין"],
  ];
  const link = `${appUrl()}/admin/support`;
  await emailProvider().send({
    to: platformAdminEmail(),
    subject: `${KIND[t.kind]} · ${t.businessName}`.replace(/[\r\n]+/g, " ").slice(0, 150),
    text: `${lines.map(([k, v]) => `${k}:\n${v}`).join("\n\n")}\n\n${link}`,
    html: `<div dir="rtl" style="font-family:Arial,sans-serif;line-height:1.6">${lines.map(([k, v]) => `<p><b>${k}</b><br>${esc(v).replace(/\n/g, "<br>")}</p>`).join("")}<p><a href="${link}">פתיחה בלוח הניהול</a></p></div>`,
    idempotencyKey: `support-${t.id}-${t.messages.length}`,
    attempt: 1,
  });
}
