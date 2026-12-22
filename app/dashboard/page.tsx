import Link from "next/link";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { AppShell, WIDE } from "@/components/app-shell";
import { PublishButton } from "@/app/dashboard/publish-button";
import { IsoDate } from "@/lib/api/contracts";
import { OwnerAgenda } from "@/components/owner/agenda";
import { BillingBanner } from "@/components/owner/billing-banner";
import { FirstRunTutorial } from "@/components/help/tutorial";
import { DeletionBanner } from "@/components/owner/deletion-banner";
import { deletionStatus } from "@/modules/account/service";
import { OwnerNav } from "@/components/owner/owner-nav";
import { createClient } from "@/lib/supabase/server";
import { ownerContext } from "@/modules/booking/owner/service";
import { requireUser } from "@/lib/auth/session";
import { myBilling } from "@/modules/billing/entitlements";
import { CopyLink } from "@/components/owner/copy-link";
import { bookingUrl, siteHost } from "@/lib/site";
import { BUSINESS_KINDS, type BusinessKindId } from "@/modules/tenancy/business-kind";
import { listMyBusinesses } from "@/modules/tenancy/service";

/** The guided tour opens by itself only right after registration; an existing business finds it behind the "?". */
const isNew = (createdAt: string | undefined) => Boolean(createdAt) && Date.now() - new Date(createdAt!).getTime() < 2 * 86_400_000;

// Auth is enforced in proxy.ts AND re-checked here (defense in depth, docs/05 §4.2). The agenda itself is fetched from /api/owner (RLS as the signed-in user).
export default async function DashboardPage({ searchParams }: { searchParams: Promise<{ date?: string | string[] }> }) {
  const t = await getTranslations("dashboard");
  const day = IsoDate.safeParse((await searchParams).date);
  const ts = await getTranslations("settings.nav");
  const supabase = await createClient();
  // First wave: the session/MFA/terms gate and the reads that do not depend on it run together.
  const [{ claims }, businesses, owner, host] = await Promise.all([requireUser(), listMyBusinesses(supabase), ownerContext().catch(() => null), siteHost()]);
  if (businesses.length === 0 || !owner) redirect("/onboarding");
  const ctx = owner;
  const b = businesses[0];
  // Second wave: what needs the business id.
  const [billing, deletion] = await Promise.all([myBilling(ctx), deletionStatus(ctx)]);

  const settingsCards = [
    { href: "/settings/services", title: t("settingsServices"), desc: "ניהול שירותים, משכי טיפול ומחירים" },
    { href: "/settings/hours", title: t("settingsHours"), desc: "שעות פתיחה שבועיות, חגים וימים חריגים" },
    { href: "/settings/team", title: ts("team"), desc: "אנשי צוות, שעות עבודה ושיוך שירותים" },
    { href: "/settings/booking", title: ts("booking"), desc: "קישור ההזמנה, תנאי ביטול ומדיניות אי-הגעות" },
    { href: "/settings/payments", title: ts("payments"), desc: "חיבור הסליקה שלכם, מקדמות וקבלות" },
    { href: "/settings/billing", title: t("settingsBilling"), desc: "סטטוס תקופת הניסיון ומסלול המנוי" },
    { href: "/settings/security", title: ts("security"), desc: "אימות דו-שלבי והגנה על הכניסה" },
    { href: "/settings/account", title: ts("account"), desc: "ייצוא נתונים לאקסל וניהול החשבון" },
  ];

  return (
    <AppShell
      email={b.name}
      userEmail={claims.email as string}
      isPlatformAdmin={claims.email === "yotam.fried@gmail.com"}
      width={WIDE}
      nav={<OwnerNav current="calendar" />}
    >
      {isNew(b.created_at) ? <FirstRunTutorial businessId={b.id} /> : null}
      <DeletionBanner scheduledFor={deletion?.scheduledFor ?? null} timezone={ctx.business.timezone} />
      <BillingBanner billing={billing} timezone={ctx.business.timezone} />
      <section className="relative isolate overflow-hidden rounded-[1.4rem] bg-hero p-5 text-hero-foreground sm:p-7" data-testid="welcome">
        <span aria-hidden className="orb -end-20 -top-32 -z-10 size-72 bg-[radial-gradient(circle,rgb(255_199_107/0.2),transparent_68%)]" />
        <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-4">
          <h1 className="text-2xl leading-tight font-bold tracking-tight text-balance sm:text-3xl">{t("welcome", { name: `\u2068${b.name}\u2069` })}</h1>
          <div className="min-w-0 space-y-2">
            <p className="text-sm text-hero-foreground/80">{t("linkLabel")}</p>
            <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 text-foreground">
              <a href={bookingUrl(host, b.slug)} target="_blank" rel="noopener" className="min-w-0 rounded-sm font-semibold text-hero-foreground underline-offset-4 [overflow-wrap:anywhere] hover:underline"><bdi data-testid="biz-link">{`${host}/book/${b.slug}`}</bdi></a>
              <CopyLink url={bookingUrl(host, b.slug)} />
            </div>
          </div>
        </div>
      </section>
      {b.published_at || deletion ? null : <PublishButton businessId={b.id} />}
      <OwnerAgenda initialDate={day.success ? day.data : undefined} />
      <dl className="divide-y rounded-lg border bg-card">
        <div className="flex flex-col gap-1 p-4 sm:flex-row sm:justify-between sm:gap-4">
          <dt className="text-muted-foreground">{t("kind")}</dt>
          <dd className="font-semibold" data-testid="biz-kind">{BUSINESS_KINDS[b.kind as BusinessKindId]?.label ?? b.kind}</dd>
        </div>
        <div className="flex flex-col gap-1 p-4 sm:flex-row sm:justify-between sm:gap-4">
          <dt className="text-muted-foreground">{t("status")}</dt>
          <dd className="font-semibold" data-testid="biz-status">{deletion ? t("closedForDeletion") : b.published_at ? t("published") : t("draft")}</dd>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-x-4 px-4 py-2">
          <dt className="text-muted-foreground">{t("linkLabel")}</dt>
          <dd><Link href="/settings/booking" className="inline-flex min-h-11 items-center text-sm text-primary underline-offset-4 hover:underline" data-testid="change-link">{t("changeLink")}</Link></dd>
        </div>
      </dl>
      <section aria-label={t("settingsNav")} className="space-y-3 pt-2">
        <h2 className="text-base font-semibold text-foreground">{t("settingsNav")}</h2>
        <nav aria-label={t("settingsNav")} className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {settingsCards.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className="group flex flex-col justify-between rounded-xl border bg-card p-4 transition-[transform,border-color,box-shadow] duration-200 hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-pop"
            >
              <span className="text-base font-bold text-foreground group-hover:text-primary">{item.title}</span>
              <span className="mt-1 text-sm text-muted-foreground">{item.desc}</span>
            </Link>
          ))}
        </nav>
      </section>
    </AppShell>
  );
}
