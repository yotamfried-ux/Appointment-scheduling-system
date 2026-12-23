import { api, assertSameOrigin, parse, readJson } from "@/lib/api/http";
import { ConfirmBody } from "@/modules/billing/schema";
import { confirmPayment } from "@/modules/billing/service";
import { ownerContext } from "@/modules/booking/owner/service";

// Back from the hosted page. The numbers in the address are hints; SUMIT is asked, and only its answer changes the subscription (BIL-04).
export const POST = api(async (req) => {
  assertSameOrigin(req);
  const ctx = await ownerContext();
  const b = parse(ConfirmBody, await readJson(req));
  return { outcome: await confirmPayment(ctx, b.charge, b.payment ?? "") };
}, { lab: false });
