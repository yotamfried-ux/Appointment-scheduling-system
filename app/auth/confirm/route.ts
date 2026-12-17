import { redirect } from "next/navigation";
import { type NextRequest } from "next/server";
import { safeNext } from "@/lib/auth/safe-next";

/**
 * Handles Firebase email action redirects (verifyEmail, resetPassword) and legacy confirmation links.
 * Firebase Auth verifies `oobCode` directly on the client or via its hosted action handler, then
 * redirects back here with `mode` and/or `oobCode`.
 */
export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const mode = searchParams.get("mode");
  const oobCode = searchParams.get("oobCode");
  const next = safeNext(searchParams.get("next"));

  if (mode === "resetPassword" && oobCode) {
    redirect(`/auth/update-password?oobCode=${encodeURIComponent(oobCode)}`);
  }

  if (mode === "verifyEmail") {
    if (oobCode) {
      redirect(`/auth/verified?oobCode=${encodeURIComponent(oobCode)}`);
    }
    redirect("/auth/verified");
  }

  if (searchParams.get("verified") === "1") {
    redirect(next || "/auth/login?verified=1");
  }

  redirect("/auth/error?reason=expired");
}
