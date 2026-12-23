import { NextResponse, type NextRequest } from "next/server";
import { hasEnvVars } from "@/lib/utils";
import { isPreviewWithoutDb } from "@/lib/preview-isolation";
import {
  SESSION_COOKIE_NAME,
  verifySessionCookieTokenOnly,
} from "@/lib/auth/firebase-session";

// Routes reachable without a session. Everything else under PROTECTED_PREFIXES requires one.
const PUBLIC_PREFIXES = [
  "/auth",
  "/login",
  "/api/auth",
  "/api/health",
  "/api/ready",
  "/book",
  "/booking",
  "/waitlist",
  "/api/public",
  "/api/pay", // customers pay without an account; the unguessable token is the key
  "/api/lab",
  "/api/jobs",
  "/api/webhooks",
  "/privacy",
  "/terms",
  "/cookies",
  "/accessibility",
  "/robots.txt",
  "/design",
  "/preview-mode",
];

const PROTECTED_PREFIXES = [
  "/dashboard",
  "/customers",
  "/reports",
  "/settings",
  "/onboarding",
  "/billing",
  "/admin",
  "/api",
];

function isPublicPath(pathname: string) {
  return pathname === "/" || PUBLIC_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

function needsSession(pathname: string) {
  return !isPublicPath(pathname) && PROTECTED_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

export async function updateSession(request: NextRequest) {
  const response = NextResponse.next({ request });

  if (isPreviewWithoutDb() || !hasEnvVars) {
    return response;
  }

  if (needsSession(request.nextUrl.pathname)) {
    const rawCookie = request.cookies.get(SESSION_COOKIE_NAME)?.value;
    const decoded = await verifySessionCookieTokenOnly(rawCookie);

    if (!decoded) {
      if (request.nextUrl.pathname.startsWith("/api/")) {
        return NextResponse.json(
          {
            error: {
              code: "UNAUTHENTICATED", // the word the owner screens act on (lib/api/contracts.ts)
              message: "יש להתחבר מחדש.",
              requestId: `req_${crypto.randomUUID().slice(0, 8)}`,
            },
          },
          { status: 401, headers: { "Cache-Control": "no-store" } },
        );
      }
      const url = request.nextUrl.clone();
      url.pathname = "/auth/login";
      return NextResponse.redirect(url);
    }
  }

  return response;
}
