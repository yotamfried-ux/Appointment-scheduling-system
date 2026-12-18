import { NextResponse, type NextRequest } from "next/server";
import {
  revokeCurrentSessionCookie,
  SESSION_COOKIE_NAME,
  sessionCookieOptions,
} from "@/lib/auth/firebase-session";

export async function POST(request: NextRequest) {
  const raw = request.cookies.get(SESSION_COOKIE_NAME)?.value;
  await revokeCurrentSessionCookie(raw);

  const response = NextResponse.json(
    { ok: true },
    { status: 200, headers: { "Cache-Control": "no-store" } },
  );
  response.cookies.set({
    ...sessionCookieOptions(0),
    value: "",
  });
  return response;
}
