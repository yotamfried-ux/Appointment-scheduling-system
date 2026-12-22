import { api, assertSameOrigin, parse, readJson } from "@/lib/api/http";
import { RenewalBody } from "@/modules/billing/schema";
import { billingView, setRenewal } from "@/modules/billing/service";
import { ownerContext } from "@/modules/booking/owner/service";

// Cancel (the time already paid for stays) or take the cancellation back.
export const POST = api(async (req) => {
  assertSameOrigin(req);
  const ctx = await ownerContext();
  await setRenewal(ctx, parse(RenewalBody, await readJson(req)).renew);
  return billingView(ctx);
}, { lab: false });
