import "server-only";
import { ApiError, fail } from "@/lib/api/http";
import { enforce } from "@/modules/booking/public/rate-limit";
import { changePlan, confirmCheckout } from "@/modules/billing/sumit";
import { rpc } from "@/modules/payments/system";
import type { OwnerCtx } from "@/modules/booking/owner/service";
import { billingProvider } from "@/modules/billing/config";
import { myBilling, type MyBilling } from "@/modules/billing/entitlements";
import type { CheckoutResult } from "@/modules/billing/ports";
import { subscriptionLinks } from "@/modules/billing/system";

export interface PlanView {
  id: string;
  name: string;
  priceCents: number;
  interval: string;
  features: { waitlist: boolean; export: boolean; maxServices: number | null };
}

export interface BillingView extends MyBilling {
  plans: PlanView[];
  /** Only owners and admins may change the subscription. */
  canManage: boolean;
  providerName: string;
  /** SUMIT only: a cheaper plan waiting for the renewal, and what was paid (number and link of our invoice). */
  nextPlanId: string | null;
  charges: { id: string; amountCents: number; paidAt: string; documentNumber: string | null; documentUrl: string | null }[];
}

export async function billingView(ctx: OwnerCtx): Promise<BillingView> {
  const manages = ctx.role === "owner" || ctx.role === "admin";
  const [mine, plans, feats, sub, paid] = await Promise.all([
    myBilling(ctx),
    ctx.supabase.from("plans").select("id, name, price_cents, interval").eq("active", true).order("position"),
    ctx.supabase.from("plan_features").select("plan_id, key, bool_value, int_value"),
    ctx.supabase.from("subscriptions").select("next_plan_id").eq("business_id", ctx.business.id).maybeSingle(),
    manages ? ctx.supabase.from("billing_charges").select("id, amount_cents, paid_at, document_number, document_url").eq("business_id", ctx.business.id).eq("status", "paid").order("paid_at", { ascending: false }).limit(12) : { data: [] },
  ]);
  if (plans.error || feats.error) throw new Error("billing unavailable");
  const f = (id: string) => (feats.data ?? []).filter((x) => x.plan_id === id);
  return {
    ...mine,
    canManage: manages,
    nextPlanId: (sub.data as { next_plan_id: string | null } | null)?.next_plan_id ?? null,
    charges: ((paid.data ?? []) as { id: string; amount_cents: number; paid_at: string; document_number: string | null; document_url: string | null }[]).map((c) => ({ id: c.id, amountCents: c.amount_cents, paidAt: c.paid_at, documentNumber: c.document_number, documentUrl: c.document_url })),
    providerName: billingProvider().name,
    plans: (plans.data ?? []).map((p) => ({
      id: p.id as string,
      name: p.name as string,
      priceCents: p.price_cents as number,
      interval: p.interval as string,
      features: {
        waitlist: f(p.id as string).find((x) => x.key === "waitlist")?.bool_value === true,
        export: f(p.id as string).find((x) => x.key === "export")?.bool_value === true,
        maxServices: (f(p.id as string).find((x) => x.key === "max_services")?.int_value as number | null | undefined) ?? null,
      },
    })),
  };
}

function requireManager(ctx: OwnerCtx) {
  if (ctx.role !== "owner" && ctx.role !== "admin") throw fail("FORBIDDEN", "רק מנהל העסק יכול לנהל את המנוי.");
}

export async function startCheckout(ctx: OwnerCtx, planId: string, origin: string): Promise<CheckoutResult> {
  requireManager(ctx);
  const { data } = await ctx.supabase.from("plans").select("id").eq("id", planId).eq("active", true).maybeSingle();
  if (!data) throw fail("VALIDATION_FAILED", "הבקשה אינה תקינה.", [{ field: "planId", message: "החבילה אינה קיימת." }]);
  const provider = billingProvider();
  if (provider.name === "sumit") {
    const mine = await myBilling(ctx);
    if (mine.provider === "sumit" && mine.status === "canceled" && mine.currentPeriodEnd && Date.parse(mine.currentPeriodEnd) > Date.now()) throw fail("INVALID_TRANSITION", "המנוי בוטל אבל עוד פעיל. חדשו אותו קודם, ואז אפשר לשנות חבילה.");
    if (mine.provider === "sumit" && mine.status === "active" && planId !== mine.planId) return changed(ctx, planId);
    const { data: user } = await ctx.supabase.auth.getUser();
    return provider.createCheckout({ businessId: ctx.business.id, planId, returnUrl: "", customerEmail: user?.user?.email ?? undefined });
  }
  const links = await subscriptionLinks(ctx.business.id);
  return provider.createCheckout({ businessId: ctx.business.id, planId, returnUrl: `${origin}/settings/billing?checkout=return`, externalCustomerId: links.externalCustomerId });
}

/** Another plan while a paid month is running, with the card SUMIT already keeps. */
async function changed(ctx: OwnerCtx, planId: string): Promise<CheckoutResult> {
  let r;
  try {
    r = await changePlan(ctx.business.id, planId);
  } catch {
    throw fail("INVALID_TRANSITION", "אי אפשר לשנות חבילה כרגע. נסו שוב בעוד כמה דקות.");
  }
  if ("scheduled" in r) return { kind: "changed", message: "החבילה תתחלף במועד החיוב הבא. עד אז הכול נשאר כמו שהוא." };
  if (r.outcome === "paid") return { kind: "changed", message: "החבילה שודרגה. חויבתם רק בהפרש על הימים שנותרו." };
  if (r.outcome === "failed") return { kind: "changed", message: "הכרטיס סורב, והחבילה לא השתנתה." };
  return { kind: "changed", message: "עוד לא קיבלנו תשובה מחברת הסליקה. אין צורך לנסות שוב: נבדוק ונעדכן כאן." };
}

export async function confirmPayment(ctx: OwnerCtx, charge: string, payment: string): Promise<string> {
  requireManager(ctx);
  if (billingProvider().name !== "sumit") return "open";
  await enforce([{ scope: "bill-confirm", value: ctx.business.id, windowSeconds: 60, max: 30 }]);
  return confirmCheckout(ctx.business.id, charge, payment).catch((e) => {
    if (e instanceof ApiError) throw e;
    return "open"; // SUMIT did not answer: the job asks again
  });
}

export async function setRenewal(ctx: OwnerCtx, renew: boolean): Promise<void> {
  requireManager(ctx);
  await rpc("billing_owner_change", { p_business: ctx.business.id, p_cancel: !renew }).catch(() => {
    throw fail("INVALID_TRANSITION", "אי אפשר לבצע את הפעולה במצב הנוכחי.");
  });
}

export async function openPortal(ctx: OwnerCtx, origin: string): Promise<{ url: string } | null> {
  requireManager(ctx);
  const links = await subscriptionLinks(ctx.business.id);
  return billingProvider().createPortal({ businessId: ctx.business.id, returnUrl: `${origin}/settings/billing`, externalCustomerId: links.externalCustomerId });
}
