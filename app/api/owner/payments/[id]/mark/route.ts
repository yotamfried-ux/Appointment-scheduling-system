import { after } from "next/server";
import { z } from "zod";
import { api, assertSameOrigin, fail, parse, readJson } from "@/lib/api/http";
import { ownerContext } from "@/modules/booking/owner/service";
import { kickOutbox } from "@/modules/notifications/service";
import { PaymentMarkBody } from "@/modules/payments/schema";
import { markPayment } from "@/modules/payments/service";

export const POST = api<{ id: string }>(async (req, { id }) => {
  assertSameOrigin(req);
  const ctx = await ownerContext();
  if (!z.uuid().safeParse(id).success) throw fail("NOT_FOUND", "לא נמצא.");
  const r = await markPayment(ctx, id, parse(PaymentMarkBody, await readJson(req)).paid);
  after(kickOutbox); // a deposit marked as paid confirms the appointment
  return r;
}, { lab: false });
