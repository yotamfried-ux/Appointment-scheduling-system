import { NextResponse, type NextRequest } from "next/server";
import {
  createSessionFromIdToken,
  sessionCookieOptions,
} from "@/lib/auth/firebase-session";
import { enforce } from "@/modules/booking/public/rate-limit";
import { ipFromHeaders } from "@/lib/client-ip";

export async function POST(request: NextRequest) {
  try {
    const ip = ipFromHeaders(request.headers);
    try {
      await enforce([{ scope: "auth-session-ip", value: ip, windowSeconds: 600, max: 60 }]);
    } catch {
      return NextResponse.json(
        { ok: false, errorKey: "over_request_rate_limit" },
        { status: 429, headers: { "Cache-Control": "no-store" } },
      );
    }

    const body = (await request.json().catch(() => null)) as { idToken?: unknown } | null;
    const idToken = typeof body?.idToken === "string" ? body.idToken.trim() : "";
    if (!idToken) {
      return NextResponse.json(
        { ok: false, errorKey: "invalid_credentials" },
        { status: 400, headers: { "Cache-Control": "no-store" } },
      );
    }

    const { sessionCookie, session } = await createSessionFromIdToken(idToken);
    const response = NextResponse.json(
      {
        ok: true,
        userId: session.appUserId,
        emailVerified: session.emailVerified,
        aal: session.aal,
      },
      { status: 200, headers: { "Cache-Control": "no-store" } },
    );

    response.cookies.set({
      ...sessionCookieOptions(),
      value: sessionCookie,
    });
    return response;
  } catch (err) {
    const code = err && typeof err === "object" ? (err as { code?: string }).code : undefined;
    const errorKey =
      code === "auth/tenant-id-mismatch"
        ? "tenant_mismatch"
        : code === "auth/id-token-expired"
          ? "otp_expired"
          : "invalid_credentials";
    return NextResponse.json(
      { ok: false, errorKey },
      { status: 401, headers: { "Cache-Control": "no-store" } },
    );
  }
}
