import { BadgeCheck, CalendarCheck, Check, FileText, MessageCircle, Smartphone } from "lucide-react";
import type { CSSProperties } from "react";

// Moving pictures of the product, plain markup and CSS. Decorative (the text beside each says the same), with no invented customers, results or numbers.
const at = (s: number) => ({ "--at": `${s}s` }) as CSSProperties;

/** The day fills itself: a customer picks an hour on the phone, and the owner's calendar takes it. */
export function DayFills() {
  const rows = [
    { h: "09:00", label: "תספורת", at: 0.5 },
    { h: "10:00", label: "צבע ופן", at: 1.0 },
    { h: "11:00", label: null, at: 0 },
    { h: "12:00", label: "תספורת", at: 1.5 },
    { h: "13:00", label: "הפסקה", at: 0, rest: true },
  ];
  return (
    <div aria-hidden className="relative mx-auto w-full max-w-[25rem] pb-12 lg:pb-14" data-testid="customer-mock">
      <div className="rounded-[1.4rem] bg-card p-4 text-foreground shadow-pop sm:p-5">
        <div className="flex items-center justify-between border-b pb-3">
          <span className="text-sm font-bold">היום ביומן</span>
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-primary"><span className="size-2 rounded-full bg-primary motion-safe:animate-pulse" />מתעדכן לבד</span>
        </div>
        <ol className="mt-3 grid gap-2 text-sm">
          {rows.map((r) => (
            <li key={r.h} className="grid h-10 grid-cols-[3.2rem_1fr] items-center gap-2">
              <span className="text-xs text-muted-foreground">{r.h}</span>
              <span className="relative h-full rounded-lg bg-muted">
                <span style={at(r.label ? r.at : 2.4)} className={`absolute inset-0 flex items-center justify-between gap-2 rounded-lg px-3 font-medium ${r.rest ? "ribbon-closed text-muted-foreground" : `land-in ${r.label ? "bg-accent text-accent-foreground" : "bg-highlight text-highlight-foreground"}`}`}>
                  {r.label ?? "תור חדש מהקישור"}
                  {r.label ? null : <CalendarCheck className="size-4" />}
                </span>
              </span>
            </li>
          ))}
        </ol>
      </div>
      <div style={at(2.0)} className="land-in absolute bottom-0 start-3 flex max-w-[calc(100%-1.5rem)] items-center gap-2.5 rounded-2xl bg-card px-4 py-3 text-sm font-medium text-foreground shadow-pop">
        <Smartphone className="size-5 shrink-0 text-primary" />
        <span>לקוח בחר 11:00 ואישר<span className="block text-xs font-normal text-muted-foreground">אתם לא עניתם לאף הודעה</span></span>
      </div>
    </div>
  );
}

/** From the end of the visit to the receipt, in the order it happens. */
export function PaymentStory() {
  const steps = [
    { icon: MessageCircle, title: "קישור לתשלום נשלח בווטסאפ", sub: "עם הסכום שאישרתם" },
    { icon: BadgeCheck, title: "הלקוח שילם", sub: "ישירות לחשבון הסליקה שלכם" },
    { icon: FileText, title: "הקבלה הופקה ונשלחה", sub: "והתור סומן ״שולם״ ביומן" },
  ];
  return (
    <ol aria-hidden className="relative mx-auto grid w-full max-w-md gap-3">
      {steps.map((s, i) => (
        <li key={s.title} style={{ "--rise": `${14 + i * 14}px` } as CSSProperties} className="scroll-rise flex items-center gap-3 rounded-2xl border bg-card p-4 shadow-card">
          <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-accent text-accent-foreground"><s.icon className="size-5" /></span>
          <span className="min-w-0 flex-1 text-sm font-bold">{s.title}<span className="block text-xs font-normal text-muted-foreground">{s.sub}</span></span>
          <Check className="size-5 shrink-0 text-primary" />
        </li>
      ))}
    </ol>
  );
}
