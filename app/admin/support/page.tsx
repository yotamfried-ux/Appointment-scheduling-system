import { notFound } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { AppShell } from "@/components/app-shell";
import { OwnerNav } from "@/components/owner/owner-nav";
import { PageHeader } from "@/components/patterns/page-header";
import { Button } from "@/components/ui/button";
import { requireUser } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { isPlatformAdmin } from "@/modules/admin/service";
import type { SupportTicket } from "@/modules/support/schema";

export const metadata = { title: "פניות ומשוב", robots: { index: false, follow: false } };

const CONTEXT: Record<string, string> = { page: "מסך", browser: "דפדפן", provider: "ספק סליקה", errorCode: "קוד תקלה" };
const KIND = { bug: "תקלה", support: "עזרה", feature_request: "הצעה לשיפור", feedback: "משוב" } as const;
const STATUS = { open: "במענה אוטומטי", handed_off: "מחכה לך", solved: "נפתר לבד", closed: "נסגר" } as const;
const WHO = { user: "העסק", auto: "אוטומטי", team: "אני" } as const;

const Close = z.object({ id: z.uuid(), reply: z.string().trim().max(2000) });
async function close(form: FormData) {
  "use server";
  await requireUser();
  const input = Close.safeParse({ id: form.get("id"), reply: form.get("reply") ?? "" });
  if (!input.success) return;
  const { error } = await (await createClient()).rpc("admin_support_ticket_close", { p_id: input.data.id, p_reply: input.data.reply || null }); // the database checks that the caller is the platform admin
  if (error) throw new Error("ticket not closed");
  revalidatePath("/admin/support");
}

/** The owner portal of spec §8.2: every report with its whole story, and the ideas side by side for the roadmap. */
export default async function SupportPortal() {
  const { claims } = await requireUser();
  const supabase = await createClient();
  if (!(await isPlatformAdmin(supabase).catch(() => false))) notFound();
  const { data, error } = await supabase.rpc("admin_support_tickets", {});
  if (error) throw new Error("tickets unavailable");
  const all = (data ?? []) as SupportTicket[];
  const waiting = all.filter((t) => t.status === "handed_off");
  const groups = [
    { title: "תקלות שמחכות לך", items: waiting.filter((t) => t.kind === "bug" || t.kind === "support") },
    { title: "הצעות ומשוב", items: waiting.filter((t) => t.kind === "feature_request" || t.kind === "feedback") },
    { title: "שאר הפניות", items: all.filter((t) => t.status !== "handed_off") },
  ];
  const email = String(claims.email ?? "");
  return (
    <AppShell email={email} userEmail={email} isPlatformAdmin width="max-w-4xl" nav={<OwnerNav current="admin" />}>
      <PageHeader title="פניות ומשוב" description={`${waiting.length} מחכות לך`} />
      {groups.map((g) => (
        <section key={g.title} className="grid gap-3">
          <h2 className="text-lg font-bold">{g.title} ({g.items.length})</h2>
          {g.items.length === 0 ? <p className="text-sm text-muted-foreground">אין.</p> : g.items.map((t) => (
            <details key={t.id} className="rounded-xl border bg-card p-4" data-testid={`ticket-${t.id}`} open={t.status === "handed_off"}>
              <summary className="flex min-h-11 cursor-pointer flex-wrap items-center gap-x-3 text-sm"><b>{t.businessName}</b><span>{KIND[t.kind]}</span><span className="text-muted-foreground">{STATUS[t.status]} · <bdi>{t.createdAt.slice(0, 10).split("-").reverse().join(".")}</bdi></span></summary>
              <ol className="mt-2 grid gap-2 text-sm">{t.messages.map((m, i) => <li key={i} className="whitespace-pre-wrap"><b>{WHO[m.author]}: </b>{m.body}</li>)}</ol>
              <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">{Object.entries(t.context).map(([k, v]) => <li key={k}>{CONTEXT[k] ?? k}: {/[\u0590-\u05FF]/.test(v) ? v : <bdi>{v === "none" ? "אין" : v}</bdi>}</li>)}</ul>
              {t.status === "handed_off" ? (
                <form action={close} className="mt-3 grid gap-2">
                  <input type="hidden" name="id" value={t.id} />
                  <label className="grid gap-1 text-sm">תשובה לעסק (תופיע אצלו במסך העזרה)<textarea name="reply" maxLength={2000} className="min-h-20 rounded-md border border-input bg-card p-2" /></label>
                  <Button type="submit" className="h-11 justify-self-start">שליחה וסגירה</Button>
                </form>
              ) : null}
            </details>
          ))}
        </section>
      ))}
    </AppShell>
  );
}
