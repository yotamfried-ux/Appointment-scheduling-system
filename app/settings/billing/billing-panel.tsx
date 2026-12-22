"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import type { BillingView } from "@/modules/billing/service";

const money = (cents: number) => new Intl.NumberFormat("he-IL", { style: "currency", currency: "ILS", maximumFractionDigits: 0 }).format(cents / 100);
const day = (iso: string, tz: string) => new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(new Date(iso)).split("-").reverse().join(".");
const signature = (b: BillingView) => `${b.state}|${b.status}|${b.planId}|${b.currentPeriodEnd}|${b.cancelAtPeriodEnd}`;
const TONE: Record<BillingView["state"], string> = { trial: "bg-info-soft text-info-soft-foreground", active: "bg-success-soft text-success-soft-foreground", grace: "bg-warning-soft text-warning-soft-foreground", degraded: "bg-destructive-soft text-destructive-soft-foreground" };

export function BillingPanel({ initial, timezone }: { initial: BillingView; timezone: string }) {
  const t = useTranslations("billing");
  const router = useRouter();
  const returned = useSearchParams().get("checkout") === "return";
  const [b, setB] = useState(initial);
  const [busy, setBusy] = useState<string | null>(null);
  const [manual, setManual] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [asking, setAsking] = useState<string | null>(null); // an upgrade charges the saved card at once: never on a single tap
  // BIL-04: coming back from the payment page proves nothing. We wait for the webhook to change the state, and say so.
  const [waiting, setWaiting] = useState<"processing" | "late" | null>(returned ? "processing" : null);
  const baseline = useRef(signature(initial));

  const reload = useCallback(async () => {
    const res = await fetch("/api/owner/billing", { cache: "no-store" });
    if (res.status === 401) return router.replace("/auth/login");
    if (res.ok) setB((await res.json()) as BillingView);
  }, [router]);

  const params = useSearchParams();
  const charge = params.get("charge");
  const payment = params.get("OG-PaymentID");
  useEffect(() => {
    if (waiting !== "processing") return;
    const started = Date.now();
    const timer = setInterval(async () => {
      if (charge) await fetch("/api/owner/billing/confirm", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ charge, ...(payment && /^\d+$/.test(payment) ? { payment } : {}) }) }).catch(() => undefined);
      await reload();
      if (Date.now() - started > 60_000) setWaiting("late");
    }, 2000);
    return () => clearInterval(timer);
  }, [waiting, reload, charge, payment]);
  useEffect(() => {
    if (waiting === "processing" && signature(b) !== baseline.current) {
      setWaiting(null);
      toast(t("processed"), { variant: "success" });
      router.replace("/settings/billing");
    }
  }, [b, waiting, router, t]);

  async function post(path: string, body?: unknown) {
    const res = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    if (!res.ok) throw new Error(String(res.status));
    return res.json();
  }
  async function choose(planId: string) {
    if (busy) return;
    setBusy(planId);
    try {
      const r = (await post("/api/owner/billing/checkout", { planId })) as { kind: "redirect"; url: string } | { kind: "manual" | "changed"; message: string };
      if (r.kind === "redirect") window.location.assign(r.url);
      else if (r.kind === "changed") {
        setNotice(r.message);
        await reload();
      } else setManual(r.message);
    } catch {
      toast(t("checkoutError"), { variant: "warning" });
    } finally {
      setBusy(null);
    }
  }
  async function portal() {
    if (busy) return;
    setBusy("portal");
    try {
      const r = (await post("/api/owner/billing/portal")) as { portal: { url: string } | null };
      if (r.portal) window.location.assign(r.portal.url);
    } catch {
      toast(t("portalError"), { variant: "warning" });
    } finally {
      setBusy(null);
    }
  }

  async function renewal(renew: boolean) {
    if (busy) return;
    setBusy("renewal");
    try {
      setB((await post("/api/owner/billing/renewal", { renew })) as BillingView);
      setLeaving(false);
      toast(renew ? "המנוי ממשיך כרגיל." : "המנוי בוטל. הוא ממשיך לעבוד עד סוף התקופה ששולמה.", { variant: "success" });
    } catch {
      toast("הפעולה לא הצליחה. נסו שוב.", { variant: "warning" });
    } finally {
      setBusy(null);
    }
  }
  const own = b.provider === "sumit" && b.canManage;
  const running = own && b.status === "canceled" && b.state !== "degraded";

  const limit = b.limits.maxServices;
  const over = limit !== null && b.usage.services > limit;
  const current = b.plans.find((p) => p.id === b.planId);

  return (
    <div className="grid gap-6" data-testid="billing" data-state={b.state}>
      {waiting === "processing" ? (
        <div role="status" aria-busy="true" className="rounded-lg border border-info/40 bg-info-soft p-4 text-info-soft-foreground" data-testid="billing-processing">
          <p className="font-semibold">{t("processing")}</p>
          <p className="text-sm">{t("processingHint")}</p>
        </div>
      ) : null}
      {waiting === "late" ? <p role="status" className="rounded-lg border border-warning/40 bg-warning-soft p-4 text-sm font-medium text-warning-soft-foreground" data-testid="billing-late">{t("processingLate")}</p> : null}

      <section aria-labelledby="current" className="grid gap-3 rounded-lg border bg-card p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 id="current" className="text-sm text-muted-foreground">{t("current")}</h2>
            <p className="text-2xl font-bold tracking-tight" data-testid="billing-plan">{b.planName}</p>
          </div>
          <Badge className={TONE[b.state]} data-testid="billing-state">{t(`state.${b.state}`)}</Badge>
        </div>
        <ul className="grid gap-1 text-sm text-muted-foreground">
          {b.state === "trial" && b.trialEndsAt ? <li>{t("trialEnds", { date: day(b.trialEndsAt, timezone) })}</li> : null}
          {b.status === "canceled" && b.currentPeriodEnd ? <li>{t("cancelsOn", { date: day(b.currentPeriodEnd, timezone) })}</li> : b.status === "active" && b.currentPeriodEnd ? <li>{t("periodEnds", { date: day(b.currentPeriodEnd, timezone) })}</li> : null}
          {b.state === "grace" && b.graceUntil ? <li>{t("graceUntil", { date: day(b.graceUntil, timezone) })}</li> : null}
        </ul>
        <div className="grid gap-1 border-t pt-3 text-sm">
          <p className="text-muted-foreground">{t("services")}</p>
          <p className="font-semibold tabular-nums" data-testid="billing-usage">{limit === null ? t("servicesUnlimited", { used: b.usage.services }) : t("servicesOf", { used: b.usage.services, limit })}</p>
          {over ? <p className="text-warning-soft-foreground" role="note" data-testid="billing-over">{t("overQuota")}</p> : null}
        </div>
        {b.canManage && b.providerName === "fake" && b.status !== "trialing" ? (
          <div><Button variant="outline" disabled={busy !== null} onClick={portal} data-testid="billing-portal">{t("portal")}</Button></div>
        ) : null}
        {b.nextPlanId ? <p className="text-sm" data-testid="billing-next">בחיוב הבא תעברו לחבילת {b.plans.find((p) => p.id === b.nextPlanId)?.name}.</p> : null}
        {own && (b.status === "active" || b.status === "past_due") ? (
          leaving ? (
            <div role="group" aria-label="ביטול המנוי" className="grid gap-3 rounded-lg bg-muted p-4 text-sm">
              <p>{b.status === "active" && b.currentPeriodEnd ? <>המנוי ימשיך לעבוד עד {day(b.currentPeriodEnd, timezone)} ולא יחויב שוב.</> : "המנוי ייפסק ולא יחויב שוב."} הנתונים והתורים הקיימים נשמרים.</p>
              <div className="flex flex-wrap gap-2">
                <Button variant="destructive" className="h-11" disabled={busy !== null} onClick={() => renewal(false)} data-testid="billing-cancel-yes">ביטול המנוי</Button>
                <Button variant="outline" className="h-11" onClick={() => setLeaving(false)}>נשארים</Button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              <Button variant={b.status === "past_due" ? "default" : "outline"} className="h-11" disabled={busy !== null} onClick={() => choose(b.planId)} data-testid="billing-card">{b.status === "past_due" ? "תשלום בכרטיס אחר" : "החלפת כרטיס ותשלום החודש הבא"}</Button>
              <Button variant="ghost" className="h-11 text-muted-foreground" onClick={() => setLeaving(true)} data-testid="billing-cancel">ביטול המנוי</Button>
            </div>
          )
        ) : null}
        {running ? <div><Button className="h-11" disabled={busy !== null} onClick={() => renewal(true)} data-testid="billing-resume">ביטול הביטול, להמשיך במנוי</Button></div> : null}
      </section>
      <p role="status" className="rounded-lg border bg-card p-4 text-sm font-medium empty:hidden" data-testid="billing-notice">{notice}</p>

      {b.providerName === "manual" || manual ? (
        <p className="rounded-lg border bg-card p-4 text-sm" data-testid="billing-manual"><span className="font-semibold">{t("manualTitle")}. </span>{manual ?? t("manualDesc")}</p>
      ) : null}

      <section aria-labelledby="plans" className="grid gap-3">
        <h2 id="plans" className="text-lg font-semibold">{t("plans")}</h2>
        <ul className="grid gap-4 sm:grid-cols-2">
          {b.plans.map((p) => {
            const isCurrent = p.id === b.planId && b.state !== "degraded";
            const upgrade = current ? p.priceCents > current.priceCents : true;
            return (
              <li key={p.id} className={`grid content-start gap-3 rounded-lg border bg-card p-4 sm:p-5 ${isCurrent ? "border-primary ring-1 ring-primary/30" : ""}`} data-testid={`plan-${p.id}`}>
                <div>
                  <h3 className="text-lg font-bold">{p.name}</h3>
                  <p className="text-sm text-muted-foreground tabular-nums">{t("perMonth", { price: money(p.priceCents) })}</p>
                </div>
                <ul className="grid gap-1 text-sm">
                  <li>{p.features.maxServices === null ? t("feature.servicesUnlimited") : t("feature.services", { count: p.features.maxServices })}</li>
                  <li className={p.features.waitlist ? "" : "text-muted-foreground line-through"}>{t("feature.waitlist")}</li>
                  <li className={p.features.export ? "" : "text-muted-foreground line-through"}>{t("feature.export")}</li>
                </ul>
                {isCurrent && !(b.status === "trialing" && b.providerName === "sumit") ? (
                  <Button variant="outline" disabled>{t("thisPlan")}</Button>
                ) : b.canManage && asking === p.id ? (
                  <div role="group" aria-label="אישור השדרוג" className="grid gap-2">
                    <p className="text-sm">ההפרש על הימים שנותרו עד החיוב הבא יחויב עכשיו בכרטיס השמור.</p>
                    <Button disabled={busy !== null} onClick={() => { setAsking(null); void choose(p.id); }} data-testid={`confirm-${p.id}`}>לאשר ולחייב</Button>
                    <Button variant="ghost" onClick={() => setAsking(null)}>לא עכשיו</Button>
                  </div>
                ) : b.canManage && !running ? (
                  <Button variant={upgrade ? "default" : "outline"} disabled={busy !== null} onClick={() => (upgrade && b.provider === "sumit" && b.status === "active" ? setAsking(p.id) : choose(p.id))} data-testid={`choose-${p.id}`}>{b.status === "trialing" || b.state === "degraded" ? "הפעלת המנוי" : upgrade ? t("chooseUpgrade") : t("chooseDowngrade")}</Button>
                ) : null}
              </li>
            );
          })}
        </ul>
        {b.providerName === "sumit" ? <p className="text-sm text-muted-foreground">התשלום בכרטיס אשראי בדף מאובטח של SUMIT, ומתחדש כל חודש עד לביטול. המחירים כוללים מע״מ. הכרטיס נשמר אצל SUMIT ולא בתורי. מה שנשאר מתקופת הניסיון לא אובד: החודש ששולם מתחיל אחריה.</p> : null}
        {!b.canManage ? <p className="text-sm text-muted-foreground">{t("managerOnly")}</p> : null}
      </section>

      {b.charges.length ? (
        <section aria-labelledby="invoices" className="grid gap-3">
          <h2 id="invoices" className="text-lg font-semibold">חשבוניות</h2>
          <ul className="divide-y rounded-lg border bg-card text-sm" data-testid="billing-invoices">
            {b.charges.map((c) => (
              <li key={c.id} className="flex min-h-12 flex-wrap items-center justify-between gap-3 px-4 py-2">
                <span><bdi>{day(c.paidAt, timezone)}</bdi> · <span className="whitespace-nowrap">{c.amountCents / 100}{"\u00a0₪"}</span></span>
                {c.documentUrl ? <a href={c.documentUrl} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center font-medium text-primary underline underline-offset-4">חשבונית {c.documentNumber}</a> : <span className="text-muted-foreground">{c.documentNumber ? `חשבונית ${c.documentNumber}` : "החשבונית נשלחה במייל"}</span>}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
