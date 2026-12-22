"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/db/server";
import type { TenancyErrorCode } from "@/modules/tenancy/errors";
import { publishBusiness } from "@/modules/tenancy/service";
import { checkSession } from "@/lib/auth/live-session";
import { legalAccepted } from "@/lib/legal/gate";

export async function publishAction(businessId: unknown): Promise<{ ok: true } | { ok: false; code: TenancyErrorCode }> {
  const id = z.uuid().safeParse(businessId);
  if (!id.success) return { ok: false, code: "VALIDATION" };
  const db = await createClient();
  const { data } = await db.auth.getClaims();
  const gate = data?.claims ? await checkSession(db, data.claims) : null;
  if (!gate?.live) return { ok: false, code: "NOT_AUTHENTICATED" };
  if (!gate.secondFactor) return { ok: false, code: "FORBIDDEN" };
  if (!(await legalAccepted(db))) return { ok: false, code: "FORBIDDEN" }; // CMP-03 on actions too
  const r = await publishBusiness(db, id.data); // owner + verified email enforced in the database
  if (r.ok) revalidatePath("/dashboard");
  return r.ok ? { ok: true } : { ok: false, code: r.code };
}
