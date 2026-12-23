import Link from "next/link";
import { ChevronDown } from "lucide-react";
import { formatDayLabel } from "@/lib/lab/booking-data";
import { formatMoney } from "@/modules/reports/metrics";
import type { PaymentReport } from "@/modules/reports/service";

const count = (n: number, one: string, many: string) => (n === 1 ? one : `${n} ${many}`);

/** Reports, only for a business that connected a payment provider: what came in and which visits have no recorded payment. We know of a payment only from the provider or from the owner, so the words say "not recorded", never "did not pay". Invoices and refunds stay at the payment provider. */
export function PaymentSummary({ r, from, automatic }: { r: PaymentReport; from: string; automatic: boolean }) {
  return (
    <section aria-labelledby="money" className="grid gap-3" data-testid="payment-summary">
      <h2 id="money" className="text-lg font-semibold">תשלומים</h2>
      {!r.since ? (
        <p className="rounded-xl border bg-card p-4 text-sm text-muted-foreground sm:p-5" data-testid="payments-untracked">
          אחרי התשלום הראשון תראו כאן כמה התקבל ולאילו תורים עוד לא נרשם תשלום.
        </p>
      ) : (
        <>
          <div className="overflow-hidden rounded-xl border bg-card shadow-card">
            <dl className="grid grid-cols-2 gap-px bg-border">
              <div className="bg-card p-4 sm:p-5">
                <dt className="text-sm text-muted-foreground">התקבל</dt>
                <dd className="mt-1">
                  <span className="text-[1.75rem] leading-none font-bold tracking-tight tabular-nums sm:text-[2rem]" data-testid="received">{formatMoney(r.receivedCents)}</span>
                  <span className="mt-1.5 block text-xs text-muted-foreground">כולל מקדמות, תוספות וחבילות</span>
                </dd>
              </div>
              <div className="bg-card p-4 sm:p-5">
                <dt className="text-sm text-muted-foreground">לא נרשם תשלום</dt>
                <dd className="mt-1">
                  <span className={`text-[1.75rem] leading-none font-bold tracking-tight tabular-nums sm:text-[2rem] ${r.unpaidCents ? "marker px-1" : ""}`} data-testid="unpaid">{formatMoney(r.unpaidCents)}</span>
                  <span className="mt-1.5 block text-xs text-muted-foreground">{r.unpaidVisits ? count(r.unpaidVisits, "תור אחד שהסתיים", "תורים שהסתיימו") : "לכל התורים שהסתיימו נרשם תשלום"}</span>
                </dd>
              </div>
            </dl>
            {r.customers.length ? (
              <details className="group border-t" data-testid="unpaid-details">
                <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-sm font-semibold text-primary hover:bg-accent sm:px-5 [&::-webkit-details-marker]:hidden">
                  למי לא נרשם תשלום ({count(r.unpaidCustomers, "לקוח אחד", "לקוחות")})
                  <ChevronDown aria-hidden className="size-4 shrink-0 transition-transform group-open:rotate-180" />
                </summary>
                <ul className="divide-y border-t">
                  {r.customers.map((c) => (
                    <li key={c.id} className="grid gap-1 px-4 py-3 sm:px-5" data-testid="unpaid-customer">
                      <div className="flex items-center justify-between gap-3">
                        <Link href={`/customers/${c.id}`} className="inline-flex min-h-11 min-w-0 items-center font-semibold underline-offset-4 hover:underline">{c.name}</Link>
                        <span className="shrink-0 font-semibold tabular-nums">{formatMoney(c.cents)}</span>
                      </div>
                      <ul>
                        {c.visits.map((v) => (
                          <li key={v.id}>
                            <Link href={`/dashboard?date=${v.date}`} aria-label={`${v.service}, ${formatDayLabel(v.date, "date")}, ${formatMoney(v.cents)}: פתיחה ביומן`} className="flex min-h-11 items-center justify-between gap-3 text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">
                              <span className="min-w-0">{v.service} · {formatDayLabel(v.date, "date")}{v.sent ? " · נשלח קישור" : ""}</span>
                              <span className="shrink-0 tabular-nums">{formatMoney(v.cents)}</span>
                            </Link>
                          </li>
                        ))}
                      </ul>
                    </li>
                  ))}
                </ul>
                {r.unpaidCustomers > r.customers.length ? <p className="border-t px-4 py-3 text-sm text-muted-foreground sm:px-5">מוצגים {r.customers.length} הלקוחות עם הסכומים הגבוהים ביותר. בחרו תקופה קצרה יותר כדי לראות את השאר.</p> : null}
              </details>
            ) : null}
          </div>
          <p className="text-xs text-muted-foreground">
            {r.since > from ? <>המעקב מתחיל ב-{formatDayLabel(r.since, "date")}, היום שבו נרשם התשלום הראשון. </> : null}
            {automatic ? "תשלום בקישור מתעדכן לבד. מזומן, העברה ומסוף מסמנים ביומן, בכפתור ״תשלום״. " : "כשתשלום מתקבל, מסמנים אותו ביומן בכפתור ״תשלום״. "}
            חשבוניות וזיכויים מנוהלים אצל ספק הסליקה, וזיכוי שנעשה שם לא מתעדכן כאן.
          </p>
        </>
      )}
    </section>
  );
}
