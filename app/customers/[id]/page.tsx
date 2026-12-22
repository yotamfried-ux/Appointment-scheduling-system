import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { AppShell } from "@/components/app-shell";
import { OwnerNav } from "@/components/owner/owner-nav";
import { ModalityBadge } from "@/components/patterns/modality-badge";
import { PageHeader } from "@/components/patterns/page-header";
import { StatStrip } from "@/components/lab/dashboard/stat-strip";
import { ownerPage } from "@/lib/auth/owner-page";
import { ApiError } from "@/lib/api/http";
import { customerDetail } from "@/modules/customers/service";
import { formatMoney, STATUS_LABEL_HE, type StatusKey } from "@/modules/reports/metrics";
import { customerPackages, loadConnection } from "@/modules/payments/service";
import { zonedParts } from "@/platform/clock";
import { z } from "zod";
import { AnonymizeCustomer } from "./anonymize";
import { CustomerContactCard } from "./customer-contact-card";
import { Packages } from "./packages";
import { NotesForm } from "./notes-form";
import { PolicyOverride } from "./policy-override";

export const metadata = { title: "לקוח", robots: { index: false, follow: false } };

export default async function CustomerPage({ params }: { params: Promise<{ id: string }> }) {
  const t = await getTranslations("customers");
  const { id } = await params;
  if (!z.string().uuid().safeParse(id).success) notFound();
  const { ctx, email } = await ownerPage();
  let d;
  try {
    d = await customerDetail(ctx, id);
  } catch (e) {
    if (e instanceof ApiError && e.code === "NOT_FOUND") notFound();
    throw e;
  }
  const tz = ctx.business.timezone;
  const when = (iso: string) => {
    const p = zonedParts(new Date(iso), tz);
    return `${p.date.split("-").reverse().join(".")} · ${String(Math.floor(p.minutes / 60)).padStart(2, "0")}:${String(p.minutes % 60).padStart(2, "0")}`;
  };
  const c = d.customer;
  const gone = c.anonymizedAt !== null;
  const isAdmin = ctx.role === "admin" || ctx.role === "owner";
  const name = gone ? t("anonymizedName") : c.fullName;
  const [packages, connection, { data: pol }, { data: crow }] = await Promise.all([
    customerPackages(ctx, c.id),
    loadConnection(ctx),
    ctx.supabase.from("businesses").select("no_show_policy, no_show_threshold").eq("id", ctx.business.id).single(),
    ctx.supabase.from("customers").select("policy_override").eq("id", c.id).single(),
  ]);
  const policy = (pol?.no_show_policy ?? "off") as "off" | "warn" | "require_approval" | "block";
  const flagged = policy !== "off" && d.stats.noShows60d >= (pol?.no_show_threshold ?? 3);

  return (
    <AppShell email={email} width="max-w-4xl" nav={<OwnerNav current="customers" />}>
      <Link href="/customers" className="inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-primary underline-offset-4 hover:underline"><ArrowRight className="size-4" aria-hidden />{t("back")}</Link>
      <PageHeader title={name} description={gone ? t("detail.anonymizedNote") : t("detail.since", { date: c.createdAt.slice(0, 10).split("-").reverse().join(".") })} />
      {gone ? null : (
        <CustomerContactCard
          id={c.id}
          fullName={c.fullName}
          phone={c.phone}
          email={c.email}
          duplicates={d.duplicates}
        />
      )}
      <StatStrip
        stats={[
          { label: t("detail.visits"), value: String(d.stats.visits), hint: t("upcoming", { count: d.stats.upcoming }) },
          { label: t("detail.noShows"), value: String(d.stats.noShows), hint: t("noShows60", { count: d.stats.noShows60d }) },
          { label: t("detail.cancellations"), value: String(d.stats.cancellations), hint: "" },
          { label: t("detail.spent"), value: formatMoney(d.stats.spentCents), hint: "" },
        ]}
      />
      {gone || policy === "off" || !(flagged || crow?.policy_override) ? null : <PolicyOverride id={c.id} policy={policy} flagged={flagged} override={Boolean(crow?.policy_override)} />}
      {gone ? null : <Packages customerId={c.id} items={packages} canSell={isAdmin} connected={connection?.status === "ok"} />}
      {gone ? null : <NotesForm id={c.id} initial={c.notes ?? ""} />}
      <section aria-labelledby="history" className="grid gap-3">
        <h2 id="history" className="text-lg font-semibold">{t("detail.history")}</h2>
        {d.appointments.length === 0 ? <p className="text-sm text-muted-foreground">{t("detail.historyEmpty")}</p> : (
          <ul className="divide-y rounded-lg border bg-card" data-testid="customer-history">
            {d.appointments.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 p-4 text-sm" data-testid={`history-appt-${a.id}`}>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-semibold">{a.service}</p>
                    <ModalityBadge location={a.location} data-testid={`history-modality-${a.id}`} />
                  </div>
                  <p className="text-muted-foreground tabular-nums">{when(a.startsAt)}</p>
                </div>
                <div className="text-end"><p>{STATUS_LABEL_HE[a.status as StatusKey] ?? a.status}</p><p className="tabular-nums text-muted-foreground">{formatMoney(a.priceCents)}</p></div>
              </li>
            ))}
          </ul>
        )}
      </section>
      {isAdmin && !gone ? <AnonymizeCustomer id={c.id} name={c.fullName} /> : null}
    </AppShell>
  );
}
