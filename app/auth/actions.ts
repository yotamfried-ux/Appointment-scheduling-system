"use server";

import { cookies, headers } from "next/headers";
import { authErrorKey } from "@/lib/auth/errors";
import {
  clearPendingSignupCookie,
  getPendingSignupCookie,
  setPendingSignupCookie,
} from "@/lib/auth/pending-signup";
import {
  getServerSession,
  revokeCurrentSessionCookie,
  sessionCookieOptions,
} from "@/lib/auth/firebase-session";
import { getTenantAuth } from "@/lib/firebase/admin";
import { ipFromHeaders } from "@/lib/client-ip";
import { mailboxKey } from "@/lib/mailbox";
import { sendVerificationMail } from "@/modules/notifications/auth-mail";
import { enforce } from "@/modules/booking/public/rate-limit";

export type AuthResult = { ok: true } | { ok: false; errorKey: string };
export type LoginResult = { ok: true; mfaRequired: boolean } | { ok: false; errorKey: string };
export type VerificationCheckResult = { verified: boolean; redirect?: string };

async function origin(): Promise<string> {
  for (const v of [process.env.APP_URL, process.env.NEXT_PUBLIC_SITE_URL]) {
    try {
      if (v) return new URL(v).origin;
    } catch {
      /* malformed value: try the next one */
    }
  }
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "127.0.0.1:3000";
  const proto =
    h.get("x-forwarded-proto") ??
    (host.startsWith("127.0.0.1") || host.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}`;
}

const fail = (e: unknown): AuthResult => ({ ok: false, errorKey: authErrorKey(e) });
const str = (v: unknown, max = 256) => (typeof v === "string" && v.length > 0 && v.length <= max ? v : null);

/**
 * Per-email login rate-limit check invoked before client-side Firebase signInWithEmailAndPassword.
 */
export async function checkLoginRateLimitAction(input: { email: unknown }): Promise<AuthResult> {
  const email = str(input.email);
  if (!email) return { ok: false, errorKey: "invalid_credentials" };
  try {
    await enforce([{ scope: "login-email", value: email.trim().toLowerCase(), windowSeconds: 600, max: 10 }]);
    return { ok: true };
  } catch {
    return { ok: false, errorKey: "over_request_rate_limit" };
  }
}

export async function recordPendingSignupAction(input: { email: unknown }): Promise<AuthResult> {
  const email = str(input.email);
  if (!email) return { ok: false, errorKey: "generic" };
  // Store only email placeholder marker (never password) so cross-device polling can detect verification
  await setPendingSignupCookie({ email: email.trim().toLowerCase(), password: "firebase-pending" });
  return { ok: true };
}

/**
 * Checks whether the pending registration email has been verified in Identity Platform
 * (including verification completed on another device such as a phone).
 */
export async function checkSignupVerificationAction(): Promise<VerificationCheckResult> {
  const session = await getServerSession();
  if (session?.emailVerified) {
    await clearPendingSignupCookie();
    return { verified: true, redirect: "/dashboard" };
  }

  const pending = await getPendingSignupCookie();
  if (!pending?.email) return { verified: false };

  try {
    const record = await getTenantAuth().getUserByEmail(pending.email);
    if (record.emailVerified) {
      await clearPendingSignupCookie();
      return { verified: true, redirect: "/auth/login?verified=1" };
    }
  } catch {
    // User not found or transient failure
  }
  return { verified: false };
}

/**
 * Rate-limited resend verification action. Answer is uniform (no account enumeration).
 */
export async function resendConfirmationAction(input: { email: unknown }): Promise<AuthResult> {
  const email = str(input.email);
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
    return { ok: false, errorKey: "generic" };
  }
  const ip = ipFromHeaders(await headers());
  try {
    await enforce([
      { scope: "resend-email", value: mailboxKey(email), windowSeconds: 900, max: 3 },
      { scope: "resend-ip", value: ip, windowSeconds: 900, max: 10 },
    ]);
  } catch {
    return { ok: false, errorKey: "over_request_rate_limit" };
  }

  try {
    const tenantAuth = getTenantAuth();
    const record = await tenantAuth.getUserByEmail(email.trim());
    if (!record.emailVerified) {
      const link = await tenantAuth.generateEmailVerificationLink(email.trim(), {
        url: `${await origin()}/auth/verified`,
      });
      await sendVerificationMail(email.trim(), link);
    }
  } catch (e) {
    // The answer never tells whether the address exists; a real failure (not "no such user") must still be visible to us. No address in the log.
    const code = (e as { code?: unknown } | null)?.code;
    if (code !== "auth/user-not-found") console.error(JSON.stringify({ event: "verification_mail_failed", reason: typeof code === "string" ? code : e instanceof Error ? e.name : "unknown" }));
  }
  return { ok: true };
}

export async function forgotPasswordAction(input: { email: unknown }): Promise<AuthResult> {
  const email = str(input.email);
  if (!email) return { ok: true };
  try {
    const ip = ipFromHeaders(await headers());
    await enforce([{ scope: "forgot-ip", value: ip, windowSeconds: 900, max: 15 }]);
  } catch {
    return { ok: false, errorKey: "over_request_rate_limit" };
  }
  return { ok: true };
}

export async function updatePasswordAction(input: { password: unknown }): Promise<AuthResult> {
  const password = str(input.password, 128);
  if (!password) return { ok: false, errorKey: "generic" };
  const session = await getServerSession();
  if (!session) return { ok: false, errorKey: "invalid_credentials" };
  try {
    await getTenantAuth().updateUser(session.firebaseUid, { password });
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

export async function logoutAction(): Promise<void> {
  await revokeCurrentSessionCookie();
  try {
    const store = await cookies();
    store.set({ ...sessionCookieOptions(0), value: "" });
  } catch {
    // Ignore outside mutable cookie context
  }
}
