"use client";

import { CircleHelp, LifeBuoy, Lightbulb, Loader2, PlayCircle, UserRound, Wrench } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { TutorialDialog } from "@/components/help/tutorial";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { ApiClientError, lastApiError, ownerApi } from "@/lib/api/client";
import { cn } from "@/lib/utils";
import type { SupportKind, SupportTicket } from "@/modules/support/schema";

const browserName = () => {
  const ua = navigator.userAgent;
  const name = /Edg\//.test(ua) ? "Edge" : /OPR\//.test(ua) ? "Opera" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "אחר";
  return `${name}${/Mobi/.test(ua) ? " (נייד)" : ""}`;
};
const STATUS = { open: "בטיפול", handed_off: "אצל בעל המערכת", solved: "נפתר", closed: "נסגר" } as const;
const WHO = { user: "אתם", auto: "מענה אוטומטי", team: "צוות תורי" } as const;

/** The permanent "?" of the main navigation: the tutorial again, or a report (spec §8). */
export function HelpCenter() {
  const [open, setOpen] = useState(false);
  const [tutorial, setTutorial] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} aria-haspopup="dialog" className="inline-flex min-h-11 min-w-11 items-center justify-center gap-1.5 rounded-md px-2 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground" data-testid="help">
        <CircleHelp className="size-5" aria-hidden />
        <span className="max-[430px]:sr-only">עזרה והדרכה</span>
      </button>
      {open ? <HelpDialog onClose={() => setOpen(false)} onTutorial={() => { setOpen(false); setTutorial(true); }} /> : null}
      {tutorial ? <TutorialDialog open onClose={() => setTutorial(false)} /> : null}
    </>
  );
}

function HelpDialog({ onClose, onTutorial }: { onClose: () => void; onTutorial: () => void }) {
  const [kind, setKind] = useState<SupportKind | null>(null);
  const [ticket, setTicket] = useState<SupportTicket | null>(null);
  const [mine, setMine] = useState<SupportTicket[]>([]);
  useEffect(() => {
    let on = true;
    ownerApi.supportTickets().then((l) => on && setMine(l), () => undefined);
    return () => {
      on = false;
    };
  }, []);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92svh] overflow-y-auto sm:max-w-md" data-testid="help-dialog">
        <DialogHeader>
          <DialogTitle>{ticket ? "הפנייה שלכם" : kind ? (kind === "bug" ? "מה לא עובד?" : "מה היה עוזר לכם?") : "איך אפשר לעזור?"}</DialogTitle>
          <DialogDescription>{ticket ? STATUS[ticket.status] : kind ? "כמה מילים מספיקות. אל תכתבו מפתחות, סיסמאות או פרטי לקוחות." : "הדרכה קצרה, או פנייה אלינו."}</DialogDescription>
        </DialogHeader>
        {ticket ? <Chat ticket={ticket} onChange={setTicket} onClose={onClose} /> : kind ? <Compose kind={kind} onBack={() => setKind(null)} onSent={setTicket} /> : (
          <div className="grid gap-2">
            <Choice icon={PlayCircle} title="הדרכה מהירה" text="50 שניות על היומן, התשלומים והווטסאפ" onClick={onTutorial} testId="open-tutorial" />
            <Choice icon={Wrench} title="תקלה או שאלה" text="תשובה ראשונה מיד, ואדם אם היא לא עזרה" onClick={() => setKind("bug")} testId="report-bug" />
            <Choice icon={Lightbulb} title="הצעה לשיפור" text="מגיעה ישירות לבעל המערכת" onClick={() => setKind("feature_request")} testId="report-idea" />
            {mine.length ? (
              <section aria-label="הפניות שלי" className="mt-2 grid gap-1 border-t pt-3">
                <h3 className="text-sm font-semibold">הפניות שלי</h3>
                {mine.map((m) => <button key={m.id} type="button" className="flex min-h-11 items-center justify-between gap-3 rounded-md px-2 text-start text-sm hover:bg-accent" onClick={() => setTicket(m)}><span className="line-clamp-1 min-w-0">{m.messages[0]?.body}</span><span className="shrink-0 text-xs text-muted-foreground">{STATUS[m.status]}</span></button>)}
              </section>
            ) : null}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function Choice({ icon: Icon, title, text, onClick, testId }: { icon: typeof LifeBuoy; title: string; text: string; onClick: () => void; testId: string }) {
  return (
    <button type="button" onClick={onClick} className="flex items-center gap-4 rounded-xl border bg-card p-4 text-start transition-colors hover:border-primary hover:bg-accent/40" data-testid={testId}>
      <span className="grid size-11 shrink-0 place-items-center rounded-full bg-accent text-accent-foreground"><Icon className="size-5" aria-hidden /></span>
      <span><span className="block font-semibold">{title}</span><span className="text-sm text-muted-foreground">{text}</span></span>
    </button>
  );
}

const say = (e: unknown) => (e instanceof ApiClientError && e.code !== "NETWORK" ? e.message : "אין חיבור לשרת. נסו שוב.");
const AREA = "min-h-28 w-full rounded-md border border-input bg-card p-3 text-base outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50";

function Compose({ kind, onBack, onSent }: { kind: SupportKind; onBack: () => void; onSent: (t: SupportTicket) => void }) {
  const id = useId();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const send = async () => {
    setBusy(true);
    setError("");
    try {
      const code = lastApiError();
      onSent(await ownerApi.openTicket({ kind, message: text.trim(), context: { page: location.pathname, browser: browserName(), ...(code ? { errorCode: code } : {}) } }));
    } catch (e) {
      setError(say(e));
      setBusy(false);
    }
  };
  return (
    <div className="grid gap-3">
      <Label htmlFor={id} className="sr-only">תיאור</Label>
      <textarea id={id} className={AREA} maxLength={2000} value={text} onChange={(e) => setText(e.target.value)} data-testid="ticket-text" />
      {kind === "bug" ? <p className="text-xs text-muted-foreground">יצורפו אוטומטית: העמוד הנוכחי, סוג הדפדפן, ספק התשלום וקוד השגיאה האחרון. שום פרט על לקוחות.</p> : null}
      <p role="alert" className="text-sm font-medium text-destructive empty:hidden">{error}</p>
      <div className="flex gap-2">
        <Button type="button" className="h-11 flex-1" disabled={busy || text.trim().length < 5} onClick={() => void send()} data-testid="ticket-send">{busy ? <Loader2 className="animate-spin" aria-hidden /> : null}שליחה</Button>
        <Button type="button" variant="outline" className="h-11" onClick={onBack}>חזרה</Button>
      </div>
    </div>
  );
}

function Chat({ ticket, onChange, onClose }: { ticket: SupportTicket; onChange: (t: SupportTicket) => void; onClose: () => void }) {
  const id = useId();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const end = useRef<HTMLLIElement>(null);
  useEffect(() => {
    end.current?.scrollIntoView({ block: "nearest" }); // braces matter: newer browsers return a promise here, and an effect may not return one
  }, [ticket.messages.length]);
  const act = async (action: "message" | "handoff" | "solved") => {
    setBusy(true);
    setError("");
    try {
      onChange(await ownerApi.replyTicket(ticket.id, { action, ...(text.trim() ? { message: text.trim() } : {}) }));
      setText("");
    } catch (e) {
      setError(say(e));
    } finally {
      setBusy(false);
    }
  };
  const live = ticket.status === "open";
  return (
    <div className="grid gap-3" data-testid="ticket" data-status={ticket.status}>
      <ol className="grid gap-2" aria-live="polite">
        {ticket.messages.map((m, i) => (
          <li key={i} ref={i === ticket.messages.length - 1 ? end : undefined} className={cn("max-w-[90%] rounded-2xl px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap", m.author === "user" ? "justify-self-start bg-primary text-primary-foreground" : "justify-self-end bg-muted")}>
            <span className="mb-1 block text-xs font-semibold opacity-80">{WHO[m.author]}</span>{m.body}
          </li>
        ))}
      </ol>
      {ticket.status === "handed_off" ? <p className="flex items-center gap-2 rounded-lg bg-success-soft p-3 text-sm font-medium text-success-soft-foreground" data-testid="handed-off"><UserRound className="size-5 shrink-0" aria-hidden />{ticket.kind === "feature_request" || ticket.kind === "feedback" ? "תודה. ההצעה אצל בעל המערכת." : "הפנייה אצל בעל המערכת, עם כל הפרטים."}</p> : null}
      {live ? (
        <>
          <Label htmlFor={id} className="sr-only">תשובה</Label>
          <textarea id={id} className={cn(AREA, "min-h-20")} maxLength={2000} value={text} placeholder="עדיין לא עובד? כתבו מה קרה" onChange={(e) => setText(e.target.value)} data-testid="ticket-reply" />
          <div className="grid grid-cols-2 gap-2">
            <Button type="button" className="h-11" disabled={busy || !text.trim()} onClick={() => void act("message")} data-testid="ticket-reply-send">שליחה</Button>
            <Button type="button" variant="outline" className="h-11" disabled={busy} onClick={() => void act("solved")} data-testid="ticket-solved">הסתדר, תודה</Button>
            <Button type="button" variant="secondary" className="col-span-2 h-12 font-semibold" disabled={busy} onClick={() => void act("handoff")} data-testid="ticket-handoff"><UserRound aria-hidden />העבר לטיפול אישי</Button>
          </div>
        </>
      ) : <Button type="button" className="h-11" variant="outline" onClick={onClose}>סגירה</Button>}
      <p role="alert" className="text-sm font-medium text-destructive empty:hidden">{error}</p>
    </div>
  );
}
