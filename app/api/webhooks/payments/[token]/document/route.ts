import { api, fail, readJson } from "@/lib/api/http";
import { enforce } from "@/modules/booking/public/rate-limit";
import { PaymentToken } from "@/modules/payments/schema";
import { paymentByToken, recordDocument } from "@/modules/payments/system";

// Grow announces the number and the link of the document separately from the payment.
export const POST = api<{ token: string }>(async (req, { token }) => {
  if (!PaymentToken.safeParse(token).success) throw fail("NOT_FOUND", "לא נמצא.");
  await enforce([{ scope: "pay-hook", value: token, windowSeconds: 60, max: 30 }]);
  const p = await paymentByToken(token);
  if (!p) throw fail("NOT_FOUND", "לא נמצא.");
  await recordDocument(p, await readJson(req));
  return { ok: true };
}, { lab: false });
