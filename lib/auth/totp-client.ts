"use client";

import {
  multiFactor,
  TotpMultiFactorGenerator,
  type MultiFactorResolver,
  type TotpSecret,
  type User,
} from "firebase/auth";
import QRCode from "qrcode";

export interface TotpEnrollmentDraft {
  totpSecret: TotpSecret;
  secretKey: string;
  otpauthUrl: string;
  qrDataUrl: string;
}

/**
 * TOTP enrollment is strictly gated on a verified email address.
 * Identity Platform also rejects unverified users; enforcing it here gives an immediate,
 * predictable error code (`auth/email-not-verified`) before hitting the backend.
 */
export function assertEmailVerifiedForTotp(user: Pick<User, "emailVerified"> | null | undefined): void {
  if (!user) {
    throw Object.assign(new Error("Authentication required"), { code: "auth/requires-recent-login" });
  }
  if (!user.emailVerified) {
    throw Object.assign(new Error("Email must be verified before enrolling TOTP MFA"), {
      code: "auth/email-not-verified",
    });
  }
}

export async function createServerSessionFromUser(user: User): Promise<{
  ok: boolean;
  errorKey?: string;
  userId?: string;
  emailVerified?: boolean;
  aal?: string;
}> {
  const idToken = await user.getIdToken(true);
  const res = await fetch("/api/auth/session", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ idToken }),
  });
  return (await res.json().catch(() => ({ ok: false, errorKey: "generic" }))) as {
    ok: boolean;
    errorKey?: string;
    userId?: string;
    emailVerified?: boolean;
    aal?: string;
  };
}

export async function startTotpEnrollment(user: User, issuer = "Tori"): Promise<TotpEnrollmentDraft> {
  assertEmailVerifiedForTotp(user);
  const mfaSession = await multiFactor(user).getSession();
  const totpSecret = await TotpMultiFactorGenerator.generateSecret(mfaSession);
  const accountName = user.email || "user";
  const otpauthUrl = totpSecret.generateQrCodeUrl(accountName, issuer);
  const qrDataUrl = await QRCode.toDataURL(otpauthUrl, { width: 176, margin: 1 });
  return {
    totpSecret,
    secretKey: totpSecret.secretKey,
    otpauthUrl,
    qrDataUrl,
  };
}

export async function completeTotpEnrollment(
  user: User,
  totpSecret: TotpSecret,
  code: string,
  displayName = "Authenticator app",
): Promise<void> {
  assertEmailVerifiedForTotp(user);
  const assertion = TotpMultiFactorGenerator.assertionForEnrollment(totpSecret, code.trim());
  await multiFactor(user).enroll(assertion, displayName);
  const sessionRes = await createServerSessionFromUser(user);
  if (!sessionRes.ok) {
    throw Object.assign(new Error("Session refresh failed"), { code: sessionRes.errorKey ?? "generic" });
  }
}

export async function resolveTotpSignIn(
  resolver: MultiFactorResolver,
  code: string,
): Promise<User> {
  const totpHint = resolver.hints.find((h) => h.factorId === TotpMultiFactorGenerator.FACTOR_ID);
  if (!totpHint) {
    throw Object.assign(new Error("No TOTP factor enrolled for this account"), { code: "auth/invalid-totp" });
  }
  const assertion = TotpMultiFactorGenerator.assertionForSignIn(totpHint.uid, code.trim());
  const credential = await resolver.resolveSignIn(assertion);
  return credential.user;
}
