// Maps Firebase Identity Platform and legacy auth error codes to message keys under `auth.errors.*`
// (never show raw vendor text).
const KNOWN = new Set([
  "invalid_credentials",
  "email_not_confirmed",
  "weak_password",
  "password_pwned",
  "over_request_rate_limit",
  "over_email_send_rate_limit",
  "same_password",
  "otp_expired",
  "user_already_exists",
  "tenant_mismatch",
  "invalid_totp",
  "requires_recent_login",
]);

const FIREBASE_CODE_MAP: Record<string, string> = {
  "auth/invalid-credential": "invalid_credentials",
  "auth/wrong-password": "invalid_credentials",
  "auth/user-not-found": "invalid_credentials",
  "auth/invalid-email": "invalid_credentials",
  "auth/invalid-login-credentials": "invalid_credentials",
  "auth/user-disabled": "invalid_credentials",
  "auth/email-already-in-use": "user_already_exists",
  "auth/weak-password": "weak_password",
  "auth/too-many-requests": "over_request_rate_limit",
  "auth/invalid-verification-code": "invalid_totp",
  "auth/totp-invalid-code": "invalid_totp",
  "auth/invalid-multi-factor-session": "otp_expired",
  "auth/code-expired": "otp_expired",
  "auth/expired-action-code": "otp_expired",
  "auth/invalid-action-code": "otp_expired",
  "auth/id-token-expired": "otp_expired",
  "auth/session-cookie-expired": "otp_expired",
  "auth/tenant-id-mismatch": "tenant_mismatch",
  "auth/email-not-verified": "email_not_confirmed",
  "auth/unverified-email": "email_not_confirmed",
  "auth/requires-recent-login": "requires_recent_login",
  "auth/network-request-failed": "network",
};

export function authErrorKey(error: unknown): string {
  if (error && typeof error === "object") {
    const e = error as {
      code?: unknown;
      message?: unknown;
      name?: unknown;
      reasons?: unknown[];
      weak_password?: { reasons?: unknown[] };
    };
    if (e.code === "weak_password") {
      const reasons = e.reasons ?? e.weak_password?.reasons;
      if (Array.isArray(reasons) && reasons.includes("pwned")) {
        return "password_pwned";
      }
      return "weak_password";
    }
    if (typeof e.code === "string") {
      if (e.code in FIREBASE_CODE_MAP) return FIREBASE_CODE_MAP[e.code];
      if (KNOWN.has(e.code)) return e.code;
    }
    if (
      e.name === "AuthRetryableFetchError" ||
      (typeof e.message === "string" && /fetch failed|network/i.test(e.message))
    ) {
      return "network";
    }
  }
  return "generic";
}

/** Sign-up for an address that already has an account: helper to check code. */
export const isExistingAccount = (error: unknown): boolean =>
  !!error &&
  typeof error === "object" &&
  ((error as { code?: unknown }).code === "user_already_exists" ||
    (error as { code?: unknown }).code === "auth/email-already-in-use");
