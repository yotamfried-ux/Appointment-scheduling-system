import { after } from "next/server";
import { api, fail } from "@/lib/api/http";
import { enforce } from "@/modules/booking/public/rate-limit";
import { kickOutbox } from "@/modules/notifications/service";
import { PaymentToken } from "@/modules/payments/schema";
import { paymentByToken, verifyPayment } from "@/modules/payments/system";

// The provider's notice. None of these providers signs it, so it proves nothing: it only makes us ask the provider about the one payment this unguessable address belongs to.
async function payloadOf(req: Request): Promise<Record<string, unknown>> {
  const query = Object.fromEntries(new URL(req.url).searchParams);
  const type = req.headers.get("content-type") ?? "";
  const text = (await req.text()).slice(0, 64 * 1024);
  try {
    if (type.includes("multipart/form-data")) return { ...query, ...Object.fromEntries(await new Response(text, { headers: { "content-type": type } }).formData()) };
    if (text.trimStart().startsWith("{")) return { ...query, ...(JSON.parse(text) as Record<string, unknown>) };
    return { ...query, ...Object.fromEntries(new URLSearchParams(text)) };
  } catch {
    return query; // an unreadable notice is still a reason to look
  }
}

export const POST = api<{ token: string }>(async (req, { token }) => {
  if (!PaymentToken.safeParse(token).success) throw fail("NOT_FOUND", "לא נמצא.");
  await enforce([{ scope: "pay-hook", value: token, windowSeconds: 60, max: 30 }]);
  const p = await paymentByToken(token);
  if (!p) throw fail("NOT_FOUND", "לא נמצא.");
  let status: string;
  try {
    status = await verifyPayment(p, await payloadOf(req));
  } catch {
    throw fail("UNAVAILABLE", "נסו שוב."); // 503: the provider sends the notice again, and the job checks as well
  }
  if (status === "paid" && p.status !== "paid") after(kickOutbox);
  return { ok: true }; // never says what we found: the address holder may be the customer
}, { lab: false });
