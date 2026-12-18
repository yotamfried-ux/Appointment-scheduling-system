"use server";

import { z } from "zod";
import { getServerSession } from "@/lib/auth/firebase-session";
import { extractTotpFactors, type TotpFactorSummary } from "@/lib/auth/firebase-adapter";
import { getTenantAuth } from "@/lib/firebase/admin";
import { enforce } from "@/modules/booking/public/rate-limit";

export type ListFactorsResult =
  | { ok: true; factors: TotpFactorSummary[]; emailVerified: boolean }
  | { ok: false };

export type UnenrollResult = { ok: true } | { ok: false; errorKey?: string };
export type RateLimitResult = { ok: true } | { ok: false };

const FACTOR_ID_SCHEMA = z.string().min(1).max(128);

export async function checkMfaAttemptRateLimitAction(): Promise<RateLimitResult> {
  const session = await getServerSession();
  if (!session) return { ok: true };
  try {
    await enforce([{ scope: "mfa-verify", value: session.appUserId, windowSeconds: 600, max: 5 }]);
    return { ok: true };
  } catch {
    return { ok: false };
  }
}

export async function listTotpFactorsAction(): Promise<ListFactorsResult> {
  const session = await getServerSession();
  if (!session) return { ok: false };
  try {
    const record = await getTenantAuth().getUser(session.firebaseUid);
    if (record.disabled) return { ok: false };
    return {
      ok: true,
      factors: extractTotpFactors(record),
      emailVerified: Boolean(record.emailVerified),
    };
  } catch {
    return { ok: false };
  }
}

export async function unenrollTotpAction(input: { factorId: unknown }): Promise<UnenrollResult> {
  const parsed = FACTOR_ID_SCHEMA.safeParse(input.factorId);
  if (!parsed.success) return { ok: false, errorKey: "generic" };

  const session = await getServerSession();
  if (!session) return { ok: false, errorKey: "invalid_credentials" };

  try {
    const tenantAuth = getTenantAuth();
    const record = await tenantAuth.getUser(session.firebaseUid);
    const existing = record.multiFactor?.enrolledFactors ?? [];
    const remaining = existing
      .filter((f) => f.uid !== parsed.data)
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
    return { ok: true };
  } catch {
    return { ok: false, errorKey: "generic" };
  }
}
