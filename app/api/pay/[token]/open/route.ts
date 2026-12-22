import { api, assertSameOrigin, fail } from "@/lib/api/http";
import { clientIp, enforce } from "@/modules/booking/public/rate-limit";
import { ProviderError } from "@/modules/payments/ports";
import { PaymentToken } from "@/modules/payments/schema";
import { openPayment, paymentByToken } from "@/modules/payments/system";

// The customer pressed "pay": open the business' own hosted page and hand back its address. Opening the link in a message (GET) never reaches here.
export const POST = api<{ token: string }>(async (req, { token }) => {
  assertSameOrigin(req);
  if (!PaymentToken.safeParse(token).success) throw fail("NOT_FOUND", "לא נמצא.");
  await enforce([{ scope: "pay-ip", value: clientIp(req), windowSeconds: 60, max: 30 }, { scope: "pay-open", value: token, windowSeconds: 600, max: 15 }]);
  const p = await paymentByToken(token);
  if (!p) throw fail("NOT_FOUND", "לא נמצא.");
  if (p.status !== "pending") throw fail("INVALID_TRANSITION", p.status === "paid" ? "התשלום כבר התקבל." : "הבקשה כבר אינה פעילה.");
  try {
    return { url: await openPayment(p) };
  } catch (e) {
    if (e instanceof ProviderError) {
      console.warn(JSON.stringify({ level: "warn", msg: "payment page not opened", provider: p.provider, reason: e.code }));
      throw fail("UNAVAILABLE", `דף התשלום אינו זמין כרגע. נסו שוב בעוד רגע או פנו אל ${p.businessName}.`); // the provider's words are for the business, not for its customer
    }
    throw e;
  }
}, { lab: false });
