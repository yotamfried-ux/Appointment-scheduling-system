import "server-only";
import { cookies } from "next/headers";
import type { UserRecord } from "firebase-admin/auth";
import { getTenantAuth, getToriTenantId } from "@/lib/firebase/admin";
import {
  revokeCurrentSessionCookie,
  sessionCookieOptions,
  type VerifiedSession,
} from "@/lib/auth/firebase-session";
import { findAppUserById, syncAppUser } from "@/lib/auth/sync-user";
import type { SupabaseClient } from "@/lib/db-stub";

export interface TotpFactorSummary {
  id: string;
  factor_type: "totp";
  status: "verified";
  friendly_name?: string;
  created_at?: string;
}

export function extractTotpFactors(record: UserRecord): TotpFactorSummary[] {
  const enrolled = record.multiFactor?.enrolledFactors ?? [];
  return enrolled
    .filter((f) => f.factorId === "totp")
    .map((f) => ({
      id: f.uid,
      factor_type: "totp" as const,
      status: "verified" as const,
      friendly_name: f.displayName ?? undefined,
      created_at: f.enrollmentTime ?? undefined,
    }));
}

function mapAdminError(err: unknown): { message: string; code?: string } {
  if (err && typeof err === "object") {
    const e = err as { code?: string; message?: string };
    return { message: e.message ?? "Auth operation failed", code: e.code };
  }
  return { message: String(err) };
}

/**
 * Builds the server-side `auth` interface backed by Firebase Identity Platform
 * (strictly tenant-scoped via `getTenantAuth()`) and the verified server session.
 */
export function createFirebaseAuthAdapter(
  resolveSession: () => Promise<VerifiedSession | null>,
): SupabaseClient["auth"] {
  const getLiveUserRecord = async (session: VerifiedSession): Promise<UserRecord | null> => {
    try {
      const record = await getTenantAuth().getUser(session.firebaseUid);
      if (record.disabled) return null;
      return record;
    } catch {
      return null;
    }
  };

  return {
    getClaims: async () => {
      const session = await resolveSession();
      if (!session) return { data: { claims: null }, error: null };
      return { data: { claims: session.jwt }, error: null };
    },

    getUser: async () => {
      const session = await resolveSession();
      if (!session) return { data: { user: null }, error: null };
      const record = await getLiveUserRecord(session);
      if (!record) return { data: { user: null }, error: null };
      const factors = extractTotpFactors(record);
      return {
        data: {
          user: {
            id: session.appUserId,
            firebaseUid: session.firebaseUid,
            email: record.email ?? session.email ?? undefined,
            email_confirmed_at: record.emailVerified ? (record.metadata.creationTime ?? new Date().toISOString()) : null,
            factors,
          },
        },
        error: null,
      };
    },

    getSession: async () => {
      const session = await resolveSession();
      if (!session) return { data: { session: null }, error: null };
      return {
        data: {
          session: {
            user: {
              id: session.appUserId,
              email: session.email ?? undefined,
            },
          },
        },
        error: null,
      };
    },

    signInWithPassword: async () => ({
      data: null,
      error: { message: "Sign-in is performed via the Firebase client SDK and /api/auth/session.", code: "client_flow_required" },
    }),

    signInWithOtp: async () => ({
      data: null,
      error: { message: "OTP sign-in is not enabled on Tori.", code: "unsupported_flow" },
    }),

    signUp: async () => ({
      data: null,
      error: { message: "Sign-up is performed via the Firebase client SDK.", code: "client_flow_required" },
    }),

    signOut: async () => {
      await revokeCurrentSessionCookie();
      try {
        const store = await cookies();
        store.set({ ...sessionCookieOptions(0), value: "" });
      } catch {
        // Ignore if called outside mutable cookie context
      }
      return { error: null };
    },

    verifyOtp: async () => ({
      data: null,
      error: { message: "Email verification is handled by Firebase Auth action links.", code: "client_flow_required" },
    }),

    resetPasswordForEmail: async (email: string, options?: { redirectTo?: string }) => {
      try {
        const tenantAuth = getTenantAuth();
        await tenantAuth.generatePasswordResetLink(
          email,
          options?.redirectTo ? { url: options.redirectTo } : undefined,
        );
        return { data: {}, error: null };
      } catch (err) {
        return { data: null, error: mapAdminError(err) };
      }
    },

    updateUser: async (attrs: { password?: string; email?: string }) => {
      const session = await resolveSession();
      if (!session) return { data: null, error: { message: "Not authenticated", code: "not_authenticated" } };
      try {
        const updated = await getTenantAuth().updateUser(session.firebaseUid, {
          ...(attrs.password ? { password: attrs.password } : {}),
          ...(attrs.email ? { email: attrs.email } : {}),
        });
        return {
          data: {
            user: {
              id: session.appUserId,
              email: updated.email ?? undefined,
            },
          },
          error: null,
        };
      } catch (err) {
        return { data: null, error: mapAdminError(err) };
      }
    },

    exchangeCodeForSession: async () => ({
      data: null,
      error: { message: "Session exchange is handled by /api/auth/session.", code: "client_flow_required" },
    }),

    refreshSession: async () => {
      const session = await resolveSession();
      if (!session) return { data: { session: null }, error: { message: "Not authenticated" } };
      return { data: { session: { user: { id: session.appUserId, email: session.email ?? undefined } } }, error: null };
    },

    resend: async ({ email }: { email: string }) => {
      try {
        await getTenantAuth().generateEmailVerificationLink(email);
        return { data: {}, error: null };
      } catch (err) {
        return { data: null, error: mapAdminError(err) };
      }
    },

    mfa: {
      listFactors: async () => {
        const session = await resolveSession();
        if (!session) return { data: { all: [], totp: [], phone: [] }, error: null };
        const record = await getLiveUserRecord(session);
        if (!record) return { data: { all: [], totp: [], phone: [] }, error: null };
        const totp = extractTotpFactors(record);
        return { data: { all: totp, totp, phone: [] }, error: null };
      },

      enroll: async () => ({
        data: null,
        error: { message: "TOTP enrollment runs in the browser via Firebase multiFactor(user).enroll.", code: "client_flow_required" },
      }),

      challenge: async () => ({
        data: null,
        error: { message: "TOTP challenge runs in the browser via Firebase getMultiFactorResolver.", code: "client_flow_required" },
      }),

      verify: async () => ({
        data: null,
        error: { message: "TOTP verification runs in the browser via Firebase TotpMultiFactorGenerator.", code: "client_flow_required" },
      }),

      challengeAndVerify: async () => ({
        data: null,
        error: { message: "TOTP challenge/verify runs in the browser via Firebase TotpMultiFactorGenerator.", code: "client_flow_required" },
      }),

      unenroll: async ({ factorId }: { factorId: string }) => {
        const session = await resolveSession();
        if (!session) return { data: null, error: { message: "Not authenticated", code: "not_authenticated" } };
        try {
          const tenantAuth = getTenantAuth();
          const record = await tenantAuth.getUser(session.firebaseUid);
          const existing = record.multiFactor?.enrolledFactors ?? [];
          const remaining = existing
            .filter((f) => f.uid !== factorId)
            .map((f) => ({
              uid: f.uid,
              displayName: f.displayName,
              enrollmentTime: f.enrollmentTime,
              factorId: f.factorId,
            }));
          await tenantAuth.updateUser(session.firebaseUid, {
            multiFactor: {
              enrolledFactors: remaining.length > 0 ? (remaining as never) : null,
            },
          });
          return { data: { id: factorId }, error: null };
        } catch (err) {
          return { data: null, error: mapAdminError(err) };
        }
      },

      getAuthenticatorAssuranceLevel: async () => {
        const session = await resolveSession();
        if (!session) {
          return { data: { currentLevel: null, nextLevel: null }, error: null };
        }
        const record = await getLiveUserRecord(session);
        const hasTotp = record ? extractTotpFactors(record).length > 0 : false;
        return {
          data: {
            currentLevel: session.aal,
            nextLevel: hasTotp ? "aal2" : "aal1",
          },
          error: null,
        };
      },
    },

    admin: {
      createUser: async (attrs: { email: string; password?: string; email_confirm?: boolean; displayName?: string }) => {
        try {
          const tenantId = getToriTenantId();
          const record = await getTenantAuth().createUser({
            email: attrs.email,
            password: attrs.password,
            emailVerified: Boolean(attrs.email_confirm),
            displayName: attrs.displayName,
          });
          const appUser = await syncAppUser({
            tenantId,
            firebaseUid: record.uid,
            email: record.email ?? attrs.email,
            emailVerified: Boolean(record.emailVerified),
          });
          return {
            data: {
              user: {
                id: appUser.id,
                firebaseUid: record.uid,
                email: appUser.email ?? undefined,
              },
            },
            error: null,
          };
        } catch (err) {
          return { data: null, error: mapAdminError(err) };
        }
      },

      deleteUser: async (id: string) => {
        try {
          const row = await findAppUserById(id).catch(() => null);
          const firebaseUid = row ? row.firebase_uid : id;
          if (!firebaseUid.startsWith("legacy:")) {
            await getTenantAuth().deleteUser(firebaseUid);
          }
          return { data: {}, error: null };
        } catch (err) {
          return { data: null, error: mapAdminError(err) };
        }
      },

      getUserById: async (id: string) => {
        try {
          const row = await findAppUserById(id).catch(() => null);
          const firebaseUid = row ? row.firebase_uid : id;
          const record = await getTenantAuth().getUser(firebaseUid);
          return {
            data: {
              user: {
                id: row?.id ?? record.uid,
                firebaseUid: record.uid,
                email: record.email ?? undefined,
                factors: extractTotpFactors(record),
              },
            },
            error: null,
          };
        } catch (err) {
          return { data: null, error: mapAdminError(err) };
        }
      },

      listUsers: async (params?: { maxResults?: number; pageToken?: string }) => {
        try {
          const res = await getTenantAuth().listUsers(params?.maxResults ?? 1000, params?.pageToken);
          return {
            data: {
              users: res.users.map((u) => ({
                id: u.uid,
                email: u.email ?? undefined,
                emailVerified: u.emailVerified,
                factors: extractTotpFactors(u),
              })),
              nextPageToken: res.pageToken,
            },
            error: null,
          };
        } catch (err) {
          return { data: { users: [] }, error: mapAdminError(err) };
        }
      },

      updateUserById: async (
        id: string,
        attrs: { email?: string; password?: string; email_confirm?: boolean; disabled?: boolean },
      ) => {
        try {
          const tenantId = getToriTenantId();
          const row = await findAppUserById(id).catch(() => null);
          const firebaseUid = row ? row.firebase_uid : id;
          const record = await getTenantAuth().updateUser(firebaseUid, {
            ...(attrs.email !== undefined ? { email: attrs.email } : {}),
            ...(attrs.password !== undefined ? { password: attrs.password } : {}),
            ...(attrs.email_confirm !== undefined ? { emailVerified: attrs.email_confirm } : {}),
            ...(attrs.disabled !== undefined ? { disabled: attrs.disabled } : {}),
          });
          const appUser = await syncAppUser({
            tenantId,
            firebaseUid: record.uid,
            email: record.email ?? null,
            emailVerified: Boolean(record.emailVerified),
          });
          return {
            data: { user: { id: appUser.id, firebaseUid: record.uid, email: appUser.email ?? undefined } },
            error: null,
          };
        } catch (err) {
          return { data: null, error: mapAdminError(err) };
        }
      },

      generateLink: async (params: { type: "recovery" | "signup" | "magiclink"; email: string; options?: { redirectTo?: string } }) => {
        try {
          const tenantAuth = getTenantAuth();
          const settings = params.options?.redirectTo ? { url: params.options.redirectTo } : undefined;
          const link =
            params.type === "recovery"
              ? await tenantAuth.generatePasswordResetLink(params.email, settings)
              : await tenantAuth.generateEmailVerificationLink(params.email, settings);
          return { data: { properties: { action_link: link } }, error: null };
        } catch (err) {
          return { data: null, error: mapAdminError(err) };
        }
      },
    },
  };
}
