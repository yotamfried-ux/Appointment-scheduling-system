import { z } from "zod";

export const SUPPORT_KINDS = ["bug", "support", "feature_request", "feedback"] as const;
export type SupportKind = (typeof SUPPORT_KINDS)[number];

/** Technical facts only (spec §8.2): never keys, customers or amounts. The provider is added by the server. */
export const SupportContext = z.object({
  page: z.string().max(120).regex(/^\/[a-z0-9/_-]*$/i).transform((p) => p.replace(/[0-9a-f]{8}-[0-9a-f-]{27,}/gi, "…")).optional().catch(undefined),
  browser: z.string().max(60).optional().catch(undefined),
  errorCode: z.string().max(40).regex(/^[A-Z_]+$/).optional().catch(undefined),
});
export const SupportTicketBody = z.object({ kind: z.enum(SUPPORT_KINDS), message: z.string().trim().min(5).max(2000), context: SupportContext.default({}) });
export const SupportReplyBody = z.object({ action: z.enum(["message", "handoff", "solved"]), message: z.string().trim().max(2000).optional() }).refine((b) => b.action !== "message" || Boolean(b.message), { path: ["message"], message: "חסר תוכן." });

export interface SupportMessage {
  author: "user" | "auto" | "team";
  body: string;
  at: string;
}
export interface SupportTicket {
  id: string;
  kind: SupportKind;
  status: "open" | "handed_off" | "solved" | "closed";
  autoReplies: number;
  createdAt: string;
  businessName: string;
  context: Record<string, string>;
  messages: SupportMessage[];
}
