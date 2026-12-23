import { api, assertSameOrigin, parse, readJson } from "@/lib/api/http";
import { ownerContext } from "@/modules/booking/owner/service";
import { PunchBody } from "@/modules/payments/schema";
import { punchPackage } from "@/modules/payments/service";

export const POST = api(async (req) => {
  assertSameOrigin(req);
  const ctx = await ownerContext();
  const b = parse(PunchBody, await readJson(req));
  return punchPackage(ctx, b.packageId, b.appointmentId);
}, { lab: false });
