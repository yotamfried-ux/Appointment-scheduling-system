import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import type { DecodedIdToken } from "firebase-admin/auth";
import { getTenantAuth, getToriTenantId } from "@/lib/firebase/admin";
import { syncAppUser } from "@/lib/auth/sync-user";

export const SESSION_COOKIE_NAME = "tori_session";
/** 5 days — well within Firebase's 14-day maximum for session cookies. */
export const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 5;
export const SESSION_DURATION_MS = SESSION_MAX_AGE_SECONDS * 1000;

export interface VerifiedSession {
  appUserId: string;
  firebaseUid: string;
  tenantId: string;
  email: string | null;
  emailVerified: boolean;
  aal: "aal1" | "aal2";
  jwt: Record<string, unknown>;
}

export interface SessionVerifierDeps {
  verifySessionCookie: (cookie: string, checkRevoked: boolean) => Promise<DecodedIdToken>;
  expectedTenantId: string;
  syncUser?: typeof syncAppUser;
}

export function extractAalFromDecodedToken(decoded: DecodedIdToken): "aal1" | "aal2" {
  const secondFactor = decoded.firebase?.sign_in_second_factor;
  return secondFactor === "totp" ? "aal2" : "aal1";
}

export function assertTenantClaim(decoded: DecodedIdToken, expectedTenantId: string): boolean {
  return Boolean(
    expectedTenantId &&
      decoded.firebase &&
      typeof decoded.firebase.tenant === "string" &&
      decoded.firebase.tenant === expectedTenantId,
  );
}

/**
 * Verifies a Firebase session cookie using the tenant-scoped verifier with checkRevoked=true,
 * explicitly asserts `decoded.firebase.tenant === FIREBASE_TENANT_ID_TORI`,
 * and resolves/syncs the internal `app_users.id` UUID.
 */
export async function verifySessionCookieValue(
  cookieValue: string | undefined | null,
  deps?: SessionVerifierDeps,
): Promise<VerifiedSession | null> {
  if (!cookieValue || cookieValue.trim() === "") return null;

  try {
    const expectedTenantId = deps?.expectedTenantId ?? getToriTenantId();
    const verifier = deps?.verifySessionCookie ?? ((c, rev) => getTenantAuth().verifySessionCookie(c, rev));
    const decoded = await verifier(cookieValue, true);

    if (!assertTenantClaim(decoded, expectedTenantId)) {
      return null;
    }

    const email = typeof decoded.email === "string" ? decoded.email : null;
    const emailVerified = Boolean(decoded.email_verified);
    const aal = extractAalFromDecodedToken(decoded);

    const syncFn = deps?.syncUser ?? syncAppUser;
    const appUser = await syncFn({
      tenantId: expectedTenantId,
      firebaseUid: decoded.uid,
      email,
      emailVerified,
    });

    const jwt: Record<string, unknown> = {
      sub: appUser.id,
      firebase_uid: decoded.uid,
      email: appUser.email,
      email_verified: emailVerified,
      tenant: expectedTenantId,
      aal,
      sign_in_second_factor: decoded.firebase?.sign_in_second_factor ?? null,
    };

    return {
      appUserId: appUser.id,
      firebaseUid: decoded.uid,
      tenantId: expectedTenantId,
      email: appUser.email,
      emailVerified,
      aal,
      jwt,
    };
  } catch {
    return null;
  }
}

/**
 * Verifies a session cookie without touching the database (useful in lightweight checks
 * such as middleware/proxy when only authentication validity + tenant assertion are required).
 */
export async function verifySessionCookieTokenOnly(
  cookieValue: string | undefined | null,
  deps?: Pick<SessionVerifierDeps, "verifySessionCookie" | "expectedTenantId">,
): Promise<DecodedIdToken | null> {
  if (!cookieValue || cookieValue.trim() === "") return null;
  try {
    const expectedTenantId = deps?.expectedTenantId ?? getToriTenantId();
    const verifier = deps?.verifySessionCookie ?? ((c, rev) => getTenantAuth().verifySessionCookie(c, rev));
    const decoded = await verifier(cookieValue, true);
    if (!assertTenantClaim(decoded, expectedTenantId)) {
      return null;
    }
    return decoded;
  } catch {
    return null;
  }
}

export function sessionCookieOptions(maxAge = SESSION_MAX_AGE_SECONDS) {
  return {
    name: SESSION_COOKIE_NAME,
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/",
    maxAge,
  };
}

/**
 * Memoized per-request session lookup for Server Components, Server Actions, and Route Handlers.
 */
export const getServerSession = cache(async function getServerSession(): Promise<VerifiedSession | null> {
  let rawCookie: string | undefined;
  try {
    const store = await cookies();
    rawCookie = store.get(SESSION_COOKIE_NAME)?.value;
  } catch {
    // Called outside a Next.js request context (e.g., unit tests or build-time prerender)
    return null;
  }
  return verifySessionCookieValue(rawCookie);
});

export async function createSessionFromIdToken(idToken: string): Promise<{
  sessionCookie: string;
  session: VerifiedSession;
}> {
  const expectedTenantId = getToriTenantId();
  const tenantAuth = getTenantAuth();

  const decoded = await tenantAuth.verifyIdToken(idToken, true);
  if (!assertTenantClaim(decoded, expectedTenantId)) {
    throw Object.assign(new Error("Tenant mismatch"), { code: "auth/tenant-id-mismatch" });
  }

  const email = typeof decoded.email === "string" ? decoded.email : null;
  const emailVerified = Boolean(decoded.email_verified);
  const aal = extractAalFromDecodedToken(decoded);

  const appUser = await syncAppUser({
    tenantId: expectedTenantId,
    firebaseUid: decoded.uid,
    email,
    emailVerified,
  });

  const sessionCookie = await tenantAuth.createSessionCookie(idToken, {
    expiresIn: SESSION_DURATION_MS,
  });

  const session: VerifiedSession = {
    appUserId: appUser.id,
    firebaseUid: decoded.uid,
    tenantId: expectedTenantId,
    email: appUser.email,
    emailVerified,
    aal,
    jwt: {
      sub: appUser.id,
      firebase_uid: decoded.uid,
      email: appUser.email,
      email_verified: emailVerified,
      tenant: expectedTenantId,
      aal,
      sign_in_second_factor: decoded.firebase?.sign_in_second_factor ?? null,
    },
  };

  return { sessionCookie, session };
}

export async function revokeCurrentSessionCookie(cookieValue?: string | null): Promise<void> {
  try {
    const raw =
      cookieValue !== undefined
        ? cookieValue
        : (await cookies()).get(SESSION_COOKIE_NAME)?.value;
    if (raw) {
      const decoded = await verifySessionCookieTokenOnly(raw);
      if (decoded?.uid) {
        await getTenantAuth().revokeRefreshTokens(decoded.uid);
      }
    }
  } catch {
    // Best-effort revocation; cookie is still cleared
  }
}
