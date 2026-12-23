import { Lock } from "lucide-react";

/** "Held until paid": shown wherever the customer meets a booking that still waits for its deposit. */
export function DepositCall({ deposit }: { deposit: { url: string; amountNis: number } }) {
  return (
    <div className="mt-4 grid w-full gap-3 rounded-xl border border-warning/40 bg-warning-soft p-4 text-start text-warning-soft-foreground" data-testid="deposit-call">
      <p className="text-sm font-medium">התור ישוריין ביומן רק אחרי תשלום מקדמה של <span className="whitespace-nowrap">{deposit.amountNis}{"\u00a0₪"}</span>. הסכום יתקזז מהמחיר.</p>
      <a href={deposit.url} className="inline-flex min-h-12 items-center justify-center gap-2 rounded-md bg-primary px-4 text-base font-semibold text-primary-foreground" data-testid="deposit-pay"><Lock className="size-4" aria-hidden />לתשלום המקדמה</a>
    </div>
  );
}
