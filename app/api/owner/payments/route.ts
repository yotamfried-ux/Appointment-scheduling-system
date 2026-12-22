import { api, assertSameOrigin, parse, readJson } from "@/lib/api/http";
import { ownerContext } from "@/modules/booking/owner/service";
import { PaymentRequestBody } from "@/modules/payments/schema";
import { requestPayment } from "@/modules/payments/service";

// Ask for the balance by link, or record that it was paid on the spot (spec §5).
export const POST = api(async (req) => {
  assertSameOrigin(req);
  const ctx = await ownerContext();
  return requestPayment(ctx, parse(PaymentRequestBody, await readJson(req)));
}, { lab: false });
