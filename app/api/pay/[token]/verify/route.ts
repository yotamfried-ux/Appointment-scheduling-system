import { after } from "next/server";
import { api, assertSameOrigin, fail } from "@/lib/api/http";
import { clientIp, enforce } from "@/modules/booking/public/rate-limit";
import { kickOutbox } from "@/modules/notifications/service";
import { PaymentToken } from "@/modules/payments/schema";
import { paymentByToken, verifyPayment } from "@/modules/payments/system";

// The customer came back from the provider. What the address bar says is only a hint; the server asks the provider.
export const POST = api<{ token: string }>(async (req, { token }) => {
  assertSameOrigin(req);
  if (!PaymentToken.safeParse(token).success) throw fail("NOT_FOUND", "לא נמצא.");
  await enforce([{ scope: "pay-ip", value: clientIp(req), windowSeconds: 60, max: 30 }, { scope: "pay-verify", value: token, windowSeconds: 60, max: 20 }]);
  const p = await paymentByToken(token);
  if (!p) throw fail("NOT_FOUND", "לא נמצא.");
  const status = await verifyPayment(p, Object.fromEntries(new URL(req.url).searchParams)).catch(() => p.status);
  if (status === "paid" && p.status !== "paid") after(kickOutbox);
  return { status };
}, { lab: false });
