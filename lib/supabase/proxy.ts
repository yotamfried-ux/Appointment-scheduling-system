import { NextResponse, type NextRequest } from "next/server";
import { hasEnvVars } from "../utils";
import { isPreviewWithoutDb } from "@/lib/preview-isolation";

// Routes reachable without a session. Everything else requires one.
const PUBLIC_PREFIXES = [
  "/auth",
  "/login",
  "/api/health",
  "/api/ready",
  "/book",
  "/booking",
  "/waitlist",
  "/api/public",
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

const PROTECTED_PREFIXES = ["/dashboard", "/customers", "/reports", "/settings", "/onboarding", "/billing", "/api"];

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

  // Auth session verification is pending migration from Supabase Auth to Cloud SQL sessions (NOT_MIGRATED).
  if (needsSession(request.nextUrl.pathname)) {
    if (request.nextUrl.pathname.startsWith("/api/")) {
      return NextResponse.json(
        { error: { code: "NOT_MIGRATED", message: "Auth session validation requires Cloud SQL migration.", requestId: `req_${crypto.randomUUID().slice(0, 8)}` } },
        { status: 503, headers: { "Cache-Control": "no-store" } },
      );
    }
    const url = request.nextUrl.clone();
    url.pathname = "/auth/login";
    return NextResponse.redirect(url);
  }

  return response;
}
