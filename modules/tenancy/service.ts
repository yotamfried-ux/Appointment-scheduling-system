import "server-only";
// Tenancy service: runs with the USER's database client (tori_app role + their claims), so RLS always applies.
// Writes go through the RPCs (db/migrations/*_tenancy_core.sql); the system-db (tori_service) path is never used here.
import type { DbClient } from "@/lib/db/types";
import { mapRpcError, type TenancyErrorCode } from "@/modules/tenancy/errors";
import { slugCandidates, type CreateBusinessInput } from "@/modules/tenancy/schema";

export type Result<T> = { ok: true; value: T } | { ok: false; code: TenancyErrorCode };

export interface BusinessSummary {
  id: string;
  slug: string;
  name: string;
  kind: string;
  published_at: string | null;
  created_at?: string;
}

export async function createBusiness(db: DbClient, input: CreateBusinessInput): Promise<Result<BusinessSummary>> {
  for (const slug of slugCandidates(input.name, Math.random, input.slug)) {
    const { data, error } = await db.rpc("create_business", {
      p_name: input.name,
      p_kind: input.kind,
      p_phone: input.phone,
      p_slug: slug,
      p_services: input.services,
      p_hours: input.hours,
    });
    if (!error) {
      const summary = data as BusinessSummary;
      if (input.ownerName && input.ownerName.trim().length >= 2) {
        const { data: defaultRes } = await db
          .from("resources")
          .select("id")
          .eq("business_id", summary.id)
          .eq("is_default", true)
          .single();
        if (defaultRes?.id) {
          await db.rpc("update_staff", {
            p_resource: defaultRes.id,
            p_name: input.ownerName.trim(),
            p_active: null,
          });
        }
      }
      return { ok: true, value: summary };
    }
    const code = mapRpcError(error);
    if (code !== "SLUG_TAKEN") return { ok: false, code };
  }
  return { ok: false, code: "SLUG_TAKEN" };
}

export async function listMyBusinesses(db: DbClient): Promise<BusinessSummary[]> {
  const { data } = await db.from("businesses").select("id, slug, name, kind, published_at, created_at").order("created_at");
  return (data ?? []) as BusinessSummary[];
}

export async function publishBusiness(db: DbClient, businessId: string): Promise<Result<BusinessSummary>> {
  const { data, error } = await db.rpc("publish_business", { p_business: businessId });
  return error ? { ok: false, code: mapRpcError(error) } : { ok: true, value: data as BusinessSummary };
}
