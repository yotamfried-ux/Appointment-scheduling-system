import { api, assertSameOrigin } from "@/lib/api/http";
import { ownerContext } from "@/modules/booking/owner/service";
import { enforce } from "@/modules/booking/public/rate-limit";
import { loadConnection, testConnection } from "@/modules/payments/service";

export const POST = api(async (req) => {
  assertSameOrigin(req);
  const ctx = await ownerContext();
  await enforce([{ scope: "pay-test", value: ctx.business.id, windowSeconds: 600, max: 15 }]); // each press is a call to someone else's server
  const result = await testConnection(ctx);
  return { ...result, connection: await loadConnection(ctx) };
}, { lab: false });
