import { after } from "next/server";
import { z } from "zod";
import { api, assertSameOrigin, fail, parse, readJson } from "@/lib/api/http";
import { ownerContext } from "@/modules/booking/owner/service";
import { mailTicket, needsPerson, replyTicket } from "@/modules/support/service";
import { SupportReplyBody } from "@/modules/support/schema";

export const POST = api<{ id: string }>(async (req, { id }) => {
  assertSameOrigin(req);
  const ctx = await ownerContext();
  if (!z.uuid().safeParse(id).success) throw fail("NOT_FOUND", "לא נמצא.");
  const ticket = await replyTicket(ctx, id, parse(SupportReplyBody, await readJson(req)));
  if (needsPerson(ticket)) {
    const { data } = await ctx.supabase.auth.getUser();
    after(() => mailTicket(ticket, data?.user?.email ?? null).catch(() => console.warn(JSON.stringify({ level: "warn", msg: "support e-mail not sent", ticket: ticket.id }))));
  }
  return { ticket };
}, { lab: false });
