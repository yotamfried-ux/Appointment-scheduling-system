"use client";

import { Check, CheckCircle2, CircleAlert, ExternalLink, Loader2, Minus, PlayCircle, ShieldCheck } from "lucide-react";
import { useId, useRef, useState } from "react";
import { ProviderVideo } from "@/components/payments/provider-video";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/components/ui/toast";
import { ApiClientError, ownerApi } from "@/lib/api/client";
import { cn } from "@/lib/utils";
import { PROVIDERS, providerInfo, recommend, type ProviderInfo } from "@/modules/payments/catalog";
import type { ConnectionView } from "@/modules/payments/service";

const FAKE: ProviderInfo = { id: "fake" as ProviderInfo["id"], name: "ספק בדיקה (פיתוח בלבד)", tagline: "לא קיים בייצור", monthly: "0\u00a0₪", fee: "0%", estimate: "0\u00a0₪", smallPrint: "", pros: ["לבדיקות"], cons: ["לא אמיתי"], wallets: false, documents: true, automatic: true, keyWhere: "כל ערך מתאים; bad נדחה.", fields: [{ key: "apiKey", label: "מפתח API", secret: true, help: "" }] };
const errorText = (e: unknown) => (e instanceof ApiClientError && e.code !== "NETWORK" ? e.message : "אין חיבור לשרת. נסו שוב.");

export function PaymentsHub({ initial, canEdit, automaticWhatsapp, keysReady, allowFake }: { initial: ConnectionView | null; canEdit: boolean; automaticWhatsapp: boolean; keysReady: boolean; allowFake: boolean }) {
  const [c, setC] = useState(initial);
  const [chosen, setChosen] = useState<string | null>(initial?.provider ?? null);
  const [answers, setAnswers] = useState<{ wallets?: boolean; documents?: boolean }>({});
  const [video, setVideo] = useState<ProviderInfo | null>(null);
  const setup = useRef<HTMLDivElement>(null);
  const all = allowFake ? [...PROVIDERS, FAKE] : PROVIDERS;
  const pick = answers.wallets === undefined || answers.documents === undefined ? null : recommend(answers.wallets, answers.documents);
  const main = all.filter((p) => ["link", "sumit", "grow"].includes(p.id));
  const rest = all.filter((p) => !["link", "sumit", "grow"].includes(p.id));
  const current = chosen ? all.find((p) => p.id === chosen) : undefined;

  const choose = (id: string) => {
    setChosen(id);
    requestAnimationFrame(() => setup.current?.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" }));
  };

  if (!canEdit) return <p className="rounded-xl border bg-card p-5 text-sm" data-testid="payments-readonly">{c ? `מחובר: ${providerInfo(c.provider)?.name ?? c.provider}. ` : "עוד לא חובר אמצעי תשלום. "}רק בעל העסק או מנהל יכולים לשנות את ההגדרות.</p>;

  return (
    <div className="grid gap-8">
      {c ? <Status c={c} /> : null}

      <section aria-labelledby="guide" className="grid gap-4 rounded-xl border bg-card p-5" data-testid="guide">
        <div>
          <h2 id="guide" className="text-lg font-bold">שתי שאלות, והמלצה אחת</h2>
          <p className="text-sm text-muted-foreground">אפשר לבחור כל אפשרות, ולהחליף בכל רגע.</p>
        </div>
        <Question text="חשוב לכם שלקוחות יוכלו לשלם ב-Bit וב-Apple Pay?" value={answers.wallets} onChange={(wallets) => setAnswers((a) => ({ ...a, wallets }))} id="wallets" />
        <Question text="תרצו שקבלות וחשבוניות יופקו אוטומטית?" value={answers.documents} onChange={(documents) => setAnswers((a) => ({ ...a, documents }))} id="documents" />
        <p aria-live="polite" className="text-sm font-medium" data-testid="guide-result">{pick ? `מומלץ עבורכם: ${providerInfo(pick)!.name}` : ""}</p>
      </section>

      <section aria-labelledby="options" className="grid gap-4">
        <div>
          <h2 id="options" className="text-lg font-bold">1. בוחרים איך לגבות</h2>
          <p className="text-sm text-muted-foreground">העלות המשוערת מחושבת לעסק עם 30 תורים בחודש ב-150&nbsp;₪, מחזור של 4,500&nbsp;₪. המחירים הם של הספקים ועשויים להשתנות.</p>
        </div>
        <div className="grid gap-4 lg:grid-cols-3">
          {main.map((p) => <ProviderCard key={p.id} p={p} recommended={pick === p.id} popular={p.id === "grow" && !pick} connected={c?.provider === p.id} chosen={chosen === p.id} onChoose={() => choose(p.id)} onVideo={() => setVideo(p)} />)}
        </div>
        <h3 className="text-sm font-semibold text-muted-foreground">כבר עובדים עם אחד מאלה?</h3>
        <div className="grid gap-4 sm:grid-cols-2">
          {rest.map((p) => <ProviderCard key={p.id} p={p} recommended={false} popular={false} connected={c?.provider === p.id} chosen={chosen === p.id} onChoose={() => choose(p.id)} />)}
        </div>
      </section>

      <div ref={setup} className="scroll-mt-4">
        {current ? <Setup key={current.id} p={current} c={c?.provider === current.id ? c : null} keysReady={keysReady} onSaved={setC} /> : null}
      </div>

      {c ? <Options key={`${c.provider}-${c.status}`} c={c} automaticWhatsapp={automaticWhatsapp} onSaved={setC} /> : null}
      {c ? <Disconnect onDone={() => { setC(null); setChosen(null); }} /> : null}

      <p className="flex items-start gap-2 text-sm text-muted-foreground">
        <ShieldCheck className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
        פרטי כרטיס, תעודות זהות וחשבונות בנק לא נשמרים בתורי. התשלום מתבצע בדף המאובטח של הספק שלכם, והחזרים כספיים מבצעים בלוח הבקרה שלו.
      </p>

      <Dialog open={video !== null} onOpenChange={(o) => !o && setVideo(null)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{video?.name}</DialogTitle>
            <DialogDescription>הסבר של {video?.video?.seconds} שניות</DialogDescription>
          </DialogHeader>
          {video ? <ProviderVideo p={video} /> : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function Status({ c }: { c: ConnectionView }) {
  const ok = c.status === "ok";
  return (
    <div className={cn("flex items-center gap-3 rounded-xl border p-4", ok ? "border-success/40 bg-success-soft text-success-soft-foreground" : "border-warning/40 bg-warning-soft text-warning-soft-foreground")} data-testid="connection-status" data-status={c.status}>
      {ok ? <CheckCircle2 className="size-6 shrink-0" aria-hidden /> : <CircleAlert className="size-6 shrink-0" aria-hidden />}
      <div className="min-w-0">
        <p className="font-bold">{providerInfo(c.provider)?.name ?? "ספק בדיקה"}: {ok ? "מחובר ומוכן" : c.status === "failed" ? "הבדיקה נכשלה" : "נשמר, עוד לא נבדק"}</p>
        <p className="text-sm">{c.provider === "link" ? "את התשלומים מסמנים כ׳שולם׳ ביומן, בלחיצה אחת." : ok ? "אפשר לשלוח ללקוחות קישורי תשלום." : "לחצו ״בדוק חיבור״ כדי להתחיל לגבות."}</p>
      </div>
    </div>
  );
}

function Question({ text, value, onChange, id }: { text: string; value?: boolean; onChange: (v: boolean) => void; id: string }) {
  return (
    <fieldset className="flex flex-wrap items-center justify-between gap-3">
      <legend className="float-start min-w-0 flex-1 basis-60 text-sm font-medium">{text}</legend>
      <div className="flex gap-2">
        {([true, false] as const).map((v) => (
          <Button key={String(v)} type="button" variant={value === v ? "default" : "outline"} className="h-11 min-w-16" aria-pressed={value === v} onClick={() => onChange(v)} data-testid={`q-${id}-${v ? "yes" : "no"}`}>{v ? "כן" : "לא"}</Button>
        ))}
      </div>
    </fieldset>
  );
}

function ProviderCard({ p, recommended, popular, connected, chosen, onChoose, onVideo }: { p: ProviderInfo; recommended: boolean; popular: boolean; connected: boolean; chosen: boolean; onChoose: () => void; onVideo?: () => void }) {
  const tag = connected ? "מחובר" : recommended ? "מומלץ עבורך" : popular ? "הנוח ביותר ללקוח" : null;
  return (
    <article className={cn("relative flex flex-col gap-4 rounded-xl border bg-card p-5 transition-[box-shadow,border-color] duration-300", recommended ? "border-primary shadow-pop" : chosen && "border-primary")} data-testid={`provider-${p.id}`} data-recommended={recommended}>
      {tag ? <span className={cn("absolute -top-3 start-4 rounded-full px-3 py-0.5 text-xs font-bold", connected ? "bg-primary text-primary-foreground" : "bg-highlight text-highlight-foreground")}>{tag}</span> : null}
      <header>
        <h3 className="text-base font-bold">{p.name}</h3>
        <p className="text-sm text-muted-foreground">{p.tagline}</p>
      </header>
      <div>
        <p className="text-3xl font-bold tracking-tight">{p.estimate}</p>
        <p className="text-xs text-muted-foreground">משוער לחודש, הכול כלול</p>
      </div>
      <dl className="grid gap-1.5 text-sm">
        <div><dt className="inline text-muted-foreground">מנוי: </dt><dd className="inline font-medium">{p.monthly}</dd></div>
        <div><dt className="inline text-muted-foreground">עמלה: </dt><dd className="inline font-medium">{p.fee}</dd></div>
        {p.smallPrint ? <div><dt className="inline text-muted-foreground">אותיות קטנות: </dt><dd className="inline">{p.smallPrint}</dd></div> : null}
      </dl>
      <ul className="grid gap-1.5 text-sm">
        {p.pros.map((x) => <li key={x} className="flex items-start gap-2"><Check className="mt-0.5 size-4 shrink-0 text-primary" aria-label="יתרון:" />{x}</li>)}
        {p.cons.map((x) => <li key={x} className="flex items-start gap-2 text-muted-foreground"><Minus className="mt-0.5 size-4 shrink-0" aria-label="חיסרון:" />{x}</li>)}
      </ul>
      <div className="mt-auto grid gap-2">
        {onVideo && p.video ? <Button type="button" variant="ghost" className="h-11 justify-start px-0 text-primary has-[>svg]:px-0" onClick={onVideo} data-testid={`play-${p.id}`}><PlayCircle aria-hidden />הסבר ב-{p.video.seconds} שניות</Button> : null}
        <Button type="button" className="h-11" variant={recommended || chosen ? "default" : "outline"} aria-pressed={chosen} onClick={onChoose} data-testid={`choose-${p.id}`}>{connected ? "עריכת החיבור" : "בחירה"}</Button>
        {p.priceUrl ? <a href={p.priceUrl} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center gap-1 text-xs text-muted-foreground underline-offset-4 hover:underline"><ExternalLink className="size-3" aria-hidden />למחירון של הספק</a> : <span aria-hidden className="hidden min-h-11 sm:block" />}
      </div>
    </article>
  );
}

function Setup({ p, c, keysReady, onSaved }: { p: ProviderInfo; c: ConnectionView | null; keysReady: boolean; onSaved: (c: ConnectionView) => void }) {
  const id = useId();
  const link = p.id === "link";
  const [values, setValues] = useState<Record<string, string>>({ url: c?.url ?? "" });
  const [docKind, setDocKind] = useState<"receipt" | "invoice_receipt">(c?.docKind ?? "receipt");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const typed = p.fields.some((f) => (values[f.key] ?? "").trim() !== "");
  const complete = p.fields.every((f) => f.optional || (values[f.key] ?? "").trim() !== "");
  const dirty = !c || typed || docKind !== c.docKind;

  // One press does both: what was typed is encrypted and saved, then the provider is asked.
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setResult(null);
    try {
      const keys = Object.fromEntries(p.fields.map((f) => [f.key, (values[f.key] ?? "").trim()]).filter(([, v]) => v));
      if (link) {
        onSaved((await ownerApi.saveConnection({ provider: "link", url: values.url.trim() })).connection);
        setResult({ ok: true, text: "הקישור נשמר ומוכן לשליחה." });
      } else {
        if (dirty) onSaved((await ownerApi.saveConnection({ provider: p.id, docKind, ...(typed ? { keys } : {}) })).connection);
        const r = await ownerApi.testConnection();
        if (r.connection) onSaved(r.connection);
        setResult({ ok: r.ok, text: r.ok ? "החיבור תקין. אפשר להתחיל לקבל תשלומים." : (r.message ?? "הבדיקה נכשלה.") });
        if (r.ok) setValues({});
      }
    } catch (err) {
      setResult({ ok: false, text: err instanceof ApiClientError && err.code === "VALIDATION_FAILED" ? (link ? "הקישור צריך להתחיל ב-https ולהיות מלא." : "אחד השדות אינו תקין. בדקו שהעתקתם אותו במלואו.") : errorText(err) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <form method="post" onSubmit={submit} className="grid gap-5 rounded-xl border bg-card p-5" data-testid="setup" autoComplete="off">
      <div>
        <h2 className="text-lg font-bold">2. {link ? "מדביקים את הקישור" : "מזינים מפתחות"} · {p.name}</h2>
        <p className="text-sm text-muted-foreground"><span className="font-medium text-foreground">איפה מוצאים? </span>{p.keyWhere}</p>
      </div>
      {!keysReady && !link ? <p role="alert" className="rounded-lg bg-warning-soft p-3 text-sm text-warning-soft-foreground">שמירת מפתחות עוד לא הופעלה במערכת. פנו לתמיכה.</p> : null}
      <div className="grid gap-4 sm:grid-cols-2">
        {p.fields.map((f) => (
          <div key={f.key} className={cn("grid content-start gap-1.5", link && "sm:col-span-2")}>
            <Label htmlFor={`${id}-${f.key}`}>{f.label}{f.optional ? <span className="font-normal text-muted-foreground"> (לא חובה)</span> : null}</Label>
            <Input id={`${id}-${f.key}`} dir={c && !link && !values[f.key] ? "rtl" : "ltr"} type={f.secret ? "password" : "text"} autoComplete={f.secret ? "new-password" : "off"} spellCheck={false} maxLength={500} value={values[f.key] ?? ""} placeholder={c && !link ? "שמור ומוצפן. הקלידו רק כדי להחליף" : f.placeholder} onChange={(e) => setValues((v) => ({ ...v, [f.key]: e.target.value }))} aria-describedby={`${id}-${f.key}-h`} className="h-11 text-start" data-testid={`field-${f.key}`} />
            <p id={`${id}-${f.key}-h`} className="text-xs text-muted-foreground">{f.help}</p>
          </div>
        ))}
      </div>
      {link ? null : (
        <fieldset className="grid gap-2">
          <legend className="mb-1 text-sm font-medium">סוג העסק, לפי ההגדרה אצל הספק</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {([["receipt", "עוסק פטור או זעיר", "קבלה, ללא מע״מ"], ["invoice_receipt", "עוסק מורשה או חברה", "חשבונית מס-קבלה, כולל מע״מ"]] as const).map(([v, a, b]) => (
              <label key={v} className={cn("flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border p-3 text-sm", docKind === v && "border-primary bg-accent/50")}>
                <input type="radio" name={`${id}-doc`} className="mt-1 size-4 accent-primary" checked={docKind === v} onChange={() => setDocKind(v)} data-testid={`doc-${v}`} />
                <span><span className="block font-medium">{a}</span><span className="text-muted-foreground">{b}</span></span>
              </label>
            ))}
          </div>
        </fieldset>
      )}
      <div className="flex flex-wrap items-center gap-4">
        <Button type="submit" className="h-11" disabled={busy || (link ? !typed : !(complete || (c && !typed))) || (!keysReady && !link)} data-testid="test-connection">
          {busy ? <Loader2 className="animate-spin" aria-hidden /> : null}
          {link ? "שמירה" : "בדוק חיבור"}
        </Button>
        <p role="status" className={cn("flex min-w-0 items-center gap-2 text-sm font-medium", result?.ok ? "text-success" : "text-destructive")} data-testid="test-result" data-ok={result?.ok}>
          {result ? <>{result.ok ? <CheckCircle2 className="size-5 shrink-0" aria-hidden /> : <CircleAlert className="size-5 shrink-0" aria-hidden />}{result.text}</> : null}
        </p>
      </div>
    </form>
  );
}

function Options({ c, automaticWhatsapp, onSaved }: { c: ConnectionView; automaticWhatsapp: boolean; onSaved: (c: ConnectionView) => void }) {
  const [o, setO] = useState({ sendLink: c.sendLink, deposit: c.deposit, depositNis: String(c.depositNis), autoDocument: c.autoDocument });
  const [busy, setBusy] = useState(false);
  const link = c.provider === "link";
  const save = async (next: typeof o) => {
    const before = o;
    setO(next);
    const n = Number(next.depositNis);
    if (!Number.isFinite(n) || n < 1 || n > 10_000) return;
    setBusy(true);
    try {
      onSaved((await ownerApi.savePaymentOptions({ sendLink: next.sendLink, deposit: next.deposit, depositNis: n, autoDocument: next.autoDocument })).connection);
      toast("ההגדרה נשמרה.", { variant: "success" });
    } catch (e) {
      setO(before);
      toast(errorText(e), { variant: "error" });
    } finally {
      setBusy(false);
    }
  };
  const rows = [
    { key: "sendLink" as const, title: "שליחת קישור לתשלום בווטסאפ", text: automaticWhatsapp ? "בסיום טיפול שלא שולם מראש, הלקוח מקבל דרישת תשלום אוטומטית." : "בסיום טיפול שלא שולם מראש נוצרת דרישת תשלום. שליחה אוטומטית עוד לא הופעלה במערכת, ולכן ההודעה תחכה לכם מוכנה ביומן, לשליחה בלחיצה מהווטסאפ שלכם.", off: false },
    { key: "deposit" as const, title: "בקשת מקדמה בעת קביעת תור", text: link ? "דורש חיבור לספק סליקה: קישור קבוע לא יודע לדווח שהתשלום התקבל." : "התור משוריין רק אחרי שהמקדמה שולמה. לא שולמה תוך 30 דקות? השעה מתפנה. הסכום מתקזז מהחשבון הסופי.", off: link || c.status !== "ok" },
    { key: "autoDocument" as const, title: "הפקת מסמך אוטומטית", text: link ? "דורש חיבור לספק חשבוניות." : c.provider === "grow" ? "בתשלום בקישור, Grow מפיקה את המסמך לפי ההגדרות בחשבון שלכם. מסמך על מזומן מפיקים בלוח הבקרה שלה." : "כשמסמנים ׳שולם במקום׳ מופקת קבלה או חשבונית אצל הספק. בתשלום בקישור הספק מפיק אותה בעצמו.", off: link },
  ];
  return (
    <section aria-labelledby="toggles" className="grid gap-3" data-testid="payment-options">
      <h2 id="toggles" className="text-lg font-bold">3. שלושה מתגים, וזהו</h2>
      <div className="divide-y rounded-xl border bg-card">
        {rows.map((r) => (
          <div key={r.key} className="grid gap-3 p-4">
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0"><p id={`o-${r.key}`} className="font-medium">{r.title}</p><p className="text-sm text-muted-foreground">{r.text}</p></div>
              <Switch className="mt-1" checked={o[r.key] && !r.off} disabled={busy || r.off} aria-labelledby={`o-${r.key}`} onCheckedChange={(v) => void save({ ...o, [r.key]: v })} data-testid={`toggle-${r.key}`} />
            </div>
            {r.key === "deposit" && o.deposit && !r.off ? (
              <div className="flex items-center gap-2 text-sm">
                <Label htmlFor="deposit-sum">סכום המקדמה ב-₪</Label>
                <Input id="deposit-sum" inputMode="decimal" dir="ltr" className="h-11 w-24" value={o.depositNis} onChange={(e) => setO({ ...o, depositNis: e.target.value.replace(/[^\d.]/g, "") })} onBlur={() => Number(o.depositNis) !== c.depositNis && void save(o)} data-testid="deposit-sum" />
              </div>
            ) : null}
          </div>
        ))}
      </div>
    </section>
  );
}

function Disconnect({ onDone }: { onDone: () => void }) {
  const [ask, setAsk] = useState(false);
  const go = async () => {
    try {
      await ownerApi.removeConnection();
      toast("החיבור הוסר והמפתחות נמחקו.", { variant: "success" });
      onDone();
    } catch (e) {
      toast(errorText(e), { variant: "error" });
    }
  };
  return ask ? (
    <div role="group" aria-label="ניתוק הספק" className="flex flex-wrap items-center gap-3 rounded-xl border border-destructive/40 p-4 text-sm">
      <p className="min-w-0 flex-1 basis-60">המפתחות יימחקו, וקישורים שנשלחו ועוד לא שולמו יפסיקו לעבוד. לנתק?</p>
      <Button type="button" variant="destructive" className="h-11" onClick={() => void go()} data-testid="disconnect-yes">ניתוק ומחיקת המפתחות</Button>
      <Button type="button" variant="outline" className="h-11" onClick={() => setAsk(false)}>השארה</Button>
    </div>
  ) : <Button type="button" variant="ghost" className="h-11 justify-self-start text-muted-foreground" onClick={() => setAsk(true)} data-testid="disconnect">ניתוק הספק</Button>;
}
