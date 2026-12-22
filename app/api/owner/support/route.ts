import { after } from "next/server";
import { api, assertSameOrigin, parse, readJson } from "@/lib/api/http";
import { ownerContext } from "@/modules/booking/owner/service";
import { mailTicket, myTickets, needsPerson, openTicket } from "@/modules/support/service";
import { SupportTicketBody } from "@/modules/support/schema";

export const GET = api(async () => ({ items: await myTickets(await ownerContext()) }), { lab: false });

export const POST = api(async (req) => {
  assertSameOrigin(req);
  const ctx = await ownerContext();
  const ticket = await openTicket(ctx, parse(SupportTicketBody, await readJson(req)));
  if (needsPerson(ticket)) {
    const { data } = await ctx.supabase.auth.getUser();
    after(() => mailTicket(ticket, data?.user?.email ?? null).catch(() => console.warn(JSON.stringify({ level: "warn", msg: "support e-mail not sent", ticket: ticket.id }))));
  }
  return { ticket };
}, { lab: false });
