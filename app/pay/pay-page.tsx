import { CheckCircle2, CircleOff } from "lucide-react";
import { PayActions } from "@/app/pay/pay-actions";
import { formatDayLabel } from "@/lib/lab/booking-data";
import { nis } from "@/modules/payments/message";
import { PaymentToken } from "@/modules/payments/schema";
import { paymentByToken } from "@/modules/payments/system";
import { zonedParts } from "@/platform/clock";

const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

export async function PayPage({ token, returned = false }: { token: string; returned?: boolean }) {
  const p = PaymentToken.safeParse(token).success ? await paymentByToken(token) : null;
  if (!p)
    return (
      <main id="main" className="mx-auto grid min-h-svh max-w-md content-center gap-2 px-4 text-center" data-testid="pay-missing">
        <h1 className="text-2xl font-bold">הקישור אינו תקף</h1>
        <p className="text-muted-foreground">בקשו מהעסק קישור חדש.</p>
      </main>
    );
  const start = p.startsAt ? zonedParts(new Date(p.startsAt), p.timezone) : null;
  const due = p.kind === "deposit" && p.depositDueAt ? zonedParts(new Date(p.depositDueAt), p.timezone) : null;
  const title = p.kind === "deposit" ? "מקדמה לשריון התור" : p.kind === "package" ? "תשלום על חבילה" : "תשלום על התור";
  return (
    <main id="main" className="mx-auto grid min-h-svh w-full max-w-md content-center gap-5 px-4 py-6" data-testid="pay" data-status={p.status}>
      <div className="overflow-hidden rounded-xl border bg-card shadow-pop">
        <div className="bg-hero px-6 py-7 text-center text-hero-foreground">
          <p className="text-sm opacity-85">{p.businessName}</p>
          <h1 className="mt-1 text-lg font-semibold">{title}</h1>
          <p className="mt-3 text-5xl font-bold tracking-tight" data-testid="pay-amount"><span className="whitespace-nowrap">{nis(p.amountCents)}{"\u00a0₪"}</span></p>
        </div>
        <dl className="divide-y px-6 text-sm">
          {p.serviceName ? <Row label="שירות" value={p.serviceName} /> : p.kind === "package" ? <Row label="פירוט" value={p.description} /> : null}
          {start ? <Row label="מועד" value={<>{formatDayLabel(start.date)} · <bdi>{hhmm(start.minutes)}</bdi></>} /> : null}
          {due && p.status === "pending" ? <Row label="התור נשמר עד" value={<bdi>{hhmm(due.minutes)}</bdi>} /> : null}
        </dl>
        <div className="px-6 pt-2 pb-6">
          {p.status === "paid" ? (
            <Done kind={p.kind} documentUrl={p.documentUrl} waiting={p.kind === "deposit" && p.appointmentStatus === "pending"} lost={p.kind === "deposit" && Boolean(p.appointmentStatus?.startsWith("cancelled"))} />
          ) : p.status === "void" && !returned ? (
            <p className="flex items-center justify-center gap-2 py-3 text-center text-sm" data-testid="pay-void"><CircleOff className="size-5 shrink-0" aria-hidden />הבקשה כבר אינה פעילה. לשאלות פנו לעסק.</p>
          ) : (
            <PayActions token={token} returned={returned} fixed={p.provider === "link"} />
          )}
        </div>
      </div>
      <p className="text-center text-xs text-muted-foreground">התשלום מתבצע ישירות מול {p.businessName} אצל ספק הסליקה שלו. תורי אינה צד לעסקה ואינה שומרת פרטי תשלום.</p>
    </main>
  );
}

const Row = ({ label, value }: { label: string; value: React.ReactNode }) => (
  <div className="flex justify-between gap-4 py-3"><dt className="text-muted-foreground">{label}</dt><dd className="min-w-0 text-end font-semibold [overflow-wrap:anywhere]">{value}</dd></div>
);

function Done({ kind, documentUrl, waiting, lost }: { kind: string; documentUrl: string | null; waiting: boolean; lost: boolean }) {
  const text = lost ? "המקדמה התקבלה אחרי שהשעה כבר נתפסה. פנו לעסק לתיאום מועד אחר או להחזר." : kind === "deposit" ? (waiting ? "המקדמה התקבלה. התור ממתין לאישור העסק." : "המקדמה התקבלה והתור שוריין עבורכם.") : "התשלום התקבל. תודה!";
  return (
    <div className="grid justify-items-center gap-3 py-2 text-center" data-testid="pay-done">
      <CheckCircle2 className="size-12 text-success motion-safe:animate-in motion-safe:zoom-in-50 motion-safe:duration-500" aria-hidden />
      <p className="font-semibold text-balance">{text}</p>
      {documentUrl ? <a href={documentUrl} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center text-sm font-medium text-primary underline underline-offset-4">לצפייה בקבלה</a> : null}
    </div>
  );
}
