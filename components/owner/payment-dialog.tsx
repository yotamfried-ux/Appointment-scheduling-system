"use client";

import { Banknote, CheckCircle2, CreditCard, ExternalLink, FileText, Landmark, Loader2, MessageCircle, Ticket } from "lucide-react";
import Link from "next/link";
import { useEffect, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "@/components/ui/toast";
import { ApiClientError, ownerApi } from "@/lib/api/client";
import type { LabAppointment } from "@/lib/lab/dashboard-data";
import { nis } from "@/modules/payments/message";
import type { PackageView, PaymentResult } from "@/modules/payments/service";

export type PaymentsMode = { connected: boolean; automatic: boolean };
const METHOD = { link: "קישור", cash: "מזומן", bank_transfer: "העברה בנקאית", pos: "מסוף אשראי", package: "ניקוב בחבילה" } as const;
const KIND = { balance: "תשלום", deposit: "מקדמה", package: "חבילה" } as const;
const say = (e: unknown) => toast(e instanceof ApiClientError && e.code !== "NETWORK" ? e.message : "אין חיבור לשרת. נסו שוב.", { variant: "error" });

/** One word of payment status for an agenda row; nothing when there is nothing to say. */
export function PaymentChip({ a }: { a: LabAppointment }) {
  if (a.depositDue) return <span className="text-warning" data-testid={`pay-chip-${a.id}`}>ממתין למקדמה</span>;
  const paid = a.payments?.filter((p) => p.status === "paid") ?? [];
  if (paid.some((p) => p.kind === "balance") || (paid.length > 0 && a.owedCents === 0)) return <span className="font-medium text-success" data-testid={`pay-chip-${a.id}`}>שולם</span>;
  const open = a.payments?.find((p) => p.kind === "balance" && p.status === "pending");
  if (open) return <span className="text-warning" data-testid={`pay-chip-${a.id}`}>{open.sent ? "נשלח קישור" : "ממתין לתשלום"}</span>;
  return paid.length ? <span className="text-success" data-testid={`pay-chip-${a.id}`}>מקדמה שולמה</span> : null;
}

/** Closing the bill at the chair (spec §5, §9.3): change the sum, then one press for a WhatsApp link, or for "paid here". */
export function PaymentDialog({ a, mode, onClose, onChanged }: { a: LabAppointment; mode: PaymentsMode; onClose: () => void; onChanged: () => void }) {
  const id = useId();
  const owed = a.owedCents ?? a.priceCents ?? 0;
  const [sum, setSum] = useState(owed ? String(owed / 100) : "");
  const [extra, setExtra] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [made, setMade] = useState<PaymentResult | null>(null);
  const [packages, setPackages] = useState<PackageView[]>([]);
  const settled = a.payments?.some((p) => p.kind === "balance" && p.status === "paid") ?? false;
  const open = a.payments?.find((p) => p.status === "pending");
  const total = Math.round((Number(sum || 0) + Number(extra || 0)) * 100) / 100;
  const valid = total > 0 && total <= 100_000;

  useEffect(() => {
    if (!a.customerId || settled) return;
    let on = true;
    ownerApi.packages(a.customerId).then((all) => on && setPackages(all.filter((g) => g.active && g.used < g.total)), () => undefined);
    return () => {
      on = false;
    };
  }, [a.customerId, settled]);

  const run = async (name: string, f: () => Promise<void>) => {
    setBusy(name);
    try {
      await f();
      onChanged();
    } catch (e) {
      say(e);
    } finally {
      setBusy(null);
    }
  };
  const take = (method: "link" | "cash" | "bank_transfer" | "pos") =>
    run(method, async () => {
      const r = await ownerApi.requestPayment({ appointmentId: a.id, method, amountNis: total });
      setMade(r);
      if (r.document && !r.document.ok) toast("התשלום נרשם, אבל המסמך לא הופק.", { description: r.document.message, variant: "warning" });
    });

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92svh] overflow-y-auto sm:max-w-md" data-testid="payment-dialog">
        <DialogHeader>
          <DialogTitle>תשלום · {a.customer}</DialogTitle>
          <DialogDescription>{a.service}{a.priceCents ? <> · מחיר <span className="whitespace-nowrap">{nis(a.priceCents)}{"\u00a0₪"}</span></> : null}</DialogDescription>
        </DialogHeader>

        {a.payments?.length ? (
          <ul className="divide-y rounded-lg border text-sm" data-testid="payment-history">
            {a.payments.map((p) => (
              <li key={p.id} className="grid gap-1 p-3">
                <div className="flex items-center justify-between gap-3">
                  <span className="font-medium">{KIND[p.kind]} · {METHOD[p.method]}</span>
                  <span className={p.status === "paid" ? "font-semibold text-success" : "text-warning"}>{p.status === "paid" ? "שולם" : "ממתין"}{p.method === "package" ? null : <> · <span className="whitespace-nowrap">{nis(p.amountCents)}{"\u00a0₪"}</span></>}</span>
                </div>
                {p.reference ? <p className="text-xs text-muted-foreground">אסמכתא <bdi>{p.reference}</bdi></p> : null}
                {p.documentNumber || p.documentUrl ? <p className="flex items-center gap-1 text-xs"><FileText className="size-3.5" aria-hidden />{p.documentUrl ? <a href={p.documentUrl} target="_blank" rel="noopener noreferrer" className="font-medium text-primary underline underline-offset-4">מסמך {p.documentNumber}</a> : <>מסמך {p.documentNumber}</>}</p> : null}
                {p.documentFailed && !p.documentNumber ? <Button type="button" size="sm" variant="outline" className="h-11 justify-self-start" disabled={busy !== null} onClick={() => void run("doc", async () => { const r = await ownerApi.retryDocument(p.id); toast(r.ok ? "המסמך הופק." : (r.message ?? "המסמך לא הופק."), { variant: r.ok ? "success" : "warning" }); })}>המסמך לא הופק. ניסיון נוסף</Button> : null}
                {p.status === "pending" ? <Button type="button" variant="outline" className="h-11 justify-self-start" disabled={busy !== null} onClick={() => void run("mark", async () => { await ownerApi.markPayment(p.id, true); toast("סומן כשולם.", { variant: "success" }); onClose(); })} data-testid={`mark-paid-${p.id}`}><CheckCircle2 aria-hidden />התקבל, סימון כשולם</Button> : null}
                {p.status === "paid" && p.kind === "balance" && !p.reference && !p.documentNumber && p.method !== "package" ? <button type="button" className="min-h-11 justify-self-start text-xs text-muted-foreground underline underline-offset-4" onClick={() => void run("undo", async () => { await ownerApi.markPayment(p.id, false); toast("הסימון בוטל.", { variant: "info" }); onClose(); })}>סומן בטעות? ביטול</button> : null}
              </li>
            ))}
          </ul>
        ) : null}

        {made ? <Made r={made} onClose={onClose} /> : settled || a.depositDue ? (
          <Button type="button" className="h-11" onClick={onClose}>סגירה</Button>
        ) : (
          <div className="grid gap-4">
            <div className="grid grid-cols-2 gap-3">
              <div className="grid gap-1.5"><Label htmlFor={`${id}-s`}>{owed < (a.priceCents ?? 0) ? "יתרה אחרי מקדמה" : "סכום התור"}</Label><Input id={`${id}-s`} className="h-11" inputMode="decimal" dir="ltr" value={sum} onChange={(e) => setSum(e.target.value.replace(/[^\d.]/g, ""))} data-testid="pay-sum" /></div>
              <div className="grid gap-1.5"><Label htmlFor={`${id}-e`}>תוספת או טיפ</Label><Input id={`${id}-e`} className="h-11" inputMode="decimal" dir="ltr" value={extra} placeholder="0" onChange={(e) => setExtra(e.target.value.replace(/[^\d.]/g, ""))} data-testid="pay-extra" /></div>
            </div>
            <p className="flex items-baseline justify-between border-t pt-3"><span className="text-sm text-muted-foreground">סך הכול</span><span className="text-3xl font-bold tracking-tight" data-testid="pay-total"><span className="whitespace-nowrap">{Number.isFinite(total) ? nis(Math.round(total * 100)) : 0}{"\u00a0₪"}</span></span></p>
            {mode.connected ? (
              <Button type="button" className="h-12 text-base" disabled={!valid || busy !== null} onClick={() => void take("link")} data-testid="pay-link">{busy === "link" ? <Loader2 className="animate-spin" aria-hidden /> : <MessageCircle aria-hidden />}{open ? "שליחת קישור מעודכן בווטסאפ" : "שלח קישור לתשלום בווטסאפ"}</Button>
            ) : (
              <p className="rounded-lg bg-info-soft p-3 text-sm text-info-soft-foreground">כדי לשלוח קישור תשלום <Link href="/settings/payments" className="font-semibold underline underline-offset-4">מחברים אמצעי תשלום</Link>, אפילו קישור Bit רגיל.</p>
            )}
            <fieldset className="grid gap-2">
              <legend className="mb-2 text-sm font-medium">או שולם במקום:</legend>
              <div className="grid grid-cols-3 gap-2">
                {([["cash", "מזומן", Banknote], ["bank_transfer", "העברה", Landmark], ["pos", "מסוף", CreditCard]] as const).map(([m, label, Icon]) => (
                  <Button key={m} type="button" variant="outline" className="h-auto min-h-16 flex-col gap-1 py-2" disabled={!valid || busy !== null} onClick={() => void take(m)} data-testid={`pay-${m}`}>{busy === m ? <Loader2 className="animate-spin" aria-hidden /> : <Icon aria-hidden />}{label}</Button>
                ))}
              </div>
            </fieldset>
            {packages.map((g) => (
              <Button key={g.id} type="button" variant="outline" className="h-auto min-h-12 justify-between py-2 whitespace-normal" disabled={busy !== null} onClick={() => void run("punch", async () => { const r = await ownerApi.punchPackage(g.id, a.id); toast(`נוקבה כניסה. נשארו ${r.left}.`, { variant: "success" }); onClose(); })} data-testid={`punch-${g.id}`}><span className="flex items-center gap-2"><Ticket aria-hidden />ניקוב מ״{g.name}״</span><span className="text-muted-foreground">נשארו {g.total - g.used} מתוך {g.total}</span></Button>
            ))}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function Made({ r, onClose }: { r: PaymentResult; onClose: () => void }) {
  const copy = () => navigator.clipboard.writeText(r.payUrl ?? "").then(() => toast("הקישור הועתק.", { variant: "success" }), () => toast("ההעתקה לא הצליחה.", { variant: "error" }));
  if (r.status === "paid")
    return (
      <div className="grid justify-items-center gap-3 py-3 text-center" data-testid="payment-recorded">
        <CheckCircle2 className="size-12 text-success motion-safe:animate-in motion-safe:zoom-in-50 motion-safe:duration-300" aria-hidden />
        <p className="font-semibold">התשלום נרשם</p>
        {r.document?.ok ? r.document.url ? <a href={r.document.url} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center gap-1 text-sm font-medium text-primary underline underline-offset-4"><ExternalLink className="size-4" aria-hidden />מסמך {r.document.number}</a> : <p className="text-sm">מסמך {r.document.number}</p> : r.document?.message ? <p className="text-sm text-warning">{r.document.message}</p> : null}
        <Button type="button" className="h-11 w-full" onClick={onClose}>סגירה</Button>
      </div>
    );
  return (
    <div className="grid gap-3" data-testid="payment-link-ready">
      <p className="font-semibold">{r.sent ? "ההודעה נשלחה ללקוח בווטסאפ." : "הקישור מוכן. נשאר רק לשלוח:"}</p>
      <Button asChild className="h-12 text-base" variant={r.sent ? "outline" : "default"}><a href={r.whatsapp} target="_blank" rel="noopener noreferrer" data-testid="open-whatsapp"><MessageCircle aria-hidden />{r.sent ? "שליחה גם מהווטסאפ שלי" : "פתיחת ההודעה בווטסאפ"}</a></Button>
      <Button type="button" variant="outline" className="h-11" onClick={() => void copy()}>העתקת הקישור</Button>
      <Button type="button" variant="ghost" className="h-11" onClick={onClose}>סגירה</Button>
    </div>
  );
}
