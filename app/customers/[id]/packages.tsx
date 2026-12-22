"use client";

import { Ticket } from "lucide-react";
import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { Made } from "@/components/owner/payment-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "@/components/ui/toast";
import { ApiClientError, ownerApi } from "@/lib/api/client";
import type { PackageView, PaymentResult } from "@/modules/payments/service";

type Method = "link" | "cash" | "bank_transfer" | "pos";

/** Prepaid treatment packages with a punch counter (spec §9.2). */
export function Packages({ customerId, items, canSell, connected }: { customerId: string; items: PackageView[]; canSell: boolean; connected: boolean }) {
  const id = useId();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ name: "", uses: "10", price: "" });
  const [busy, setBusy] = useState(false);
  const [made, setMade] = useState<PaymentResult | null>(null);
  const uses = Number(f.uses);
  const price = Number(f.price);
  const valid = f.name.trim() !== "" && Number.isInteger(uses) && uses >= 1 && uses <= 200 && price > 0 && price <= 100_000;
  const sell = async (method: Method) => {
    setBusy(true);
    try {
      setMade(await ownerApi.sellPackage(customerId, { name: f.name.trim(), uses, priceNis: price, method }));
      router.refresh();
    } catch (e) {
      toast(e instanceof ApiClientError && e.code !== "NETWORK" ? e.message : "אין חיבור לשרת. נסו שוב.", { variant: "error" });
    } finally {
      setBusy(false);
    }
  };
  return (
    <section aria-labelledby={`${id}-t`} className="grid gap-3" data-testid="packages">
      <div className="flex items-center justify-between gap-3">
        <h2 id={`${id}-t`} className="text-lg font-semibold">חבילות וכרטיסיות</h2>
        {canSell && !open ? <Button type="button" variant="outline" className="h-11" onClick={() => { setMade(null); setOpen(true); }} data-testid="package-new"><Ticket aria-hidden />מכירת חבילה</Button> : null}
      </div>
      {items.length ? (
        <ul className="grid gap-3 sm:grid-cols-2">
          {items.map((g) => (
            <li key={g.id} className="grid gap-3 rounded-xl border bg-card p-4" data-testid={`package-${g.id}`}>
              <div className="flex items-start justify-between gap-3"><p className="min-w-0 font-semibold">{g.name}</p><p className="shrink-0 text-sm text-muted-foreground">{g.active ? <>נשארו <b className="text-foreground">{g.total - g.used}</b> מתוך {g.total}</> : "ממתינה לתשלום"}</p></div>
              <div role="img" aria-label={`נוצלו ${g.used} מתוך ${g.total}`} className="flex flex-wrap gap-1.5">
                {Array.from({ length: Math.min(g.total, 30) }, (_, i) => <span key={i} className={`size-4 rounded-full border ${i < Math.round((g.used / g.total) * Math.min(g.total, 30)) ? "border-primary bg-primary" : "border-input"}`} />)}
              </div>
            </li>
          ))}
        </ul>
      ) : open ? null : <p className="text-sm text-muted-foreground">אין חבילות. כשמוכרים חבילה, כל תור מנוקב ממנה בלחיצה אחת ביומן.</p>}
      {open ? (
        <div className="grid gap-4 rounded-xl border bg-card p-4">
          {made ? <Made r={made} onClose={() => { setOpen(false); setF({ name: "", uses: "10", price: "" }); }} /> : (
            <>
              <div className="grid gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]">
                <div className="grid gap-1.5"><Label htmlFor={`${id}-n`}>שם החבילה</Label><Input id={`${id}-n`} className="h-11" maxLength={80} value={f.name} placeholder="10 טיפולי פנים" onChange={(e) => setF({ ...f, name: e.target.value })} data-testid="package-name" /></div>
                <div className="grid gap-1.5"><Label htmlFor={`${id}-u`}>מספר כניסות</Label><Input id={`${id}-u`} className="h-11" inputMode="numeric" dir="ltr" value={f.uses} onChange={(e) => setF({ ...f, uses: e.target.value.replace(/\D/g, "") })} data-testid="package-uses" /></div>
                <div className="grid gap-1.5"><Label htmlFor={`${id}-p`}>מחיר ב-₪</Label><Input id={`${id}-p`} className="h-11" inputMode="decimal" dir="ltr" value={f.price} onChange={(e) => setF({ ...f, price: e.target.value.replace(/[^\d.]/g, "") })} data-testid="package-price" /></div>
              </div>
              <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
                {connected ? <Button type="button" className="h-11 col-span-2" disabled={!valid || busy} onClick={() => void sell("link")} data-testid="package-link">קישור לתשלום</Button> : null}
                {([["cash", "שולם במזומן"], ["bank_transfer", "שולם בהעברה"], ["pos", "שולם במסוף"]] as const).map(([m, label]) => <Button key={m} type="button" variant="outline" className="h-11" disabled={!valid || busy} onClick={() => void sell(m)} data-testid={`package-${m}`}>{label}</Button>)}
                <Button type="button" variant="ghost" className="h-11" onClick={() => setOpen(false)}>ביטול</Button>
              </div>
            </>
          )}
        </div>
      ) : null}
    </section>
  );
}
