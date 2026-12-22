import { ArrowLeft, CalendarDays, CalendarOff, ChartNoAxesColumn, Check, ChevronDown, FileSpreadsheet, FolderHeart, Users, X } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { Fragment, Suspense, type CSSProperties } from "react";
import { AuthButton } from "@/components/auth-button";
import { Logo } from "@/components/brand/logo";
import { LandingMotion } from "@/components/landing/motion";
import { DayFills, PaymentStory } from "@/components/landing/scenes";
import { LegalFooter } from "@/components/legal/legal-footer";
import { ThemeSwitcher } from "@/components/theme-switcher";
import { Button } from "@/components/ui/button";
import { BRAND } from "@/config/brand";
import { checkSession } from "@/lib/auth/live-session";
import { legalGateActive, missingAcceptances } from "@/lib/legal/gate";
import { createClient } from "@/lib/supabase/server";
import { isPlatformAdmin } from "@/modules/admin/service";
import { BUSINESS_KINDS, KIND_IDS } from "@/modules/tenancy/business-kind";
import { listMyBusinesses } from "@/modules/tenancy/service";

type Step = { title: string; body: string };
type Item = { title: string; body: string };
type Faq = { q: string; a: string };
/** The place of an element in its scene. */
const nth = (i: number, more: Record<string, number> = {}) => ({ "--i": i, ...more }) as CSSProperties;
type Pillar = { code: string; title: string; body: string };

const ICONS = [CalendarDays, Users, CalendarOff, FolderHeart, ChartNoAxesColumn, FileSpreadsheet];

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("home");
  const title = "מערכת ניהול יומן ותורים";
  const description = t("hero.subtitle");
  return {
    title: { absolute: title },
    description,
    alternates: { canonical: "/" },
    openGraph: { type: "website", locale: "he_IL", siteName: BRAND.name, title, description, url: "/" },
    twitter: { card: "summary_large_image", title, description },
  };
}

export default async function Home() {
  const supabase = await createClient();
  const { data: claimsData } = await supabase.auth.getClaims();
  const claims = claimsData?.claims;

  if (claims) {
    const gate = await checkSession(supabase, claims).catch(() => null);
    if (gate?.live) {
      if (!gate.secondFactor) {
        redirect("/auth/mfa");
      }
      if ((await legalGateActive().catch(() => false)) && (await missingAcceptances(supabase).catch(() => [])).length > 0) {
        redirect("/legal/accept");
      }
      const [businesses, isAdmin] = await Promise.all([
        listMyBusinesses(supabase).catch(() => []),
        isPlatformAdmin(supabase).catch(() => false),
      ]);
      if (businesses.length > 0) {
        redirect("/dashboard");
      } else if (isAdmin) {
        redirect("/admin");
      } else {
        redirect("/onboarding");
      }
    }
  }

  const t = await getTranslations("home");
  const steps = t.raw("how.steps") as Step[];
  const features = t.raw("features.items") as Item[];
  const faq = t.raw("faq.items") as Faq[];
  const pillars = t.raw("why.pillars") as Pillar[];
  const rows = t.raw("before.rows") as { old: string; new: string }[];
  const points = t.raw("pay.points") as string[];
  const nav = [["#why", t("nav.why")], ["#payments", t("nav.payments")], ["#how", t("nav.how")], ["#capabilities", t("nav.capabilities")], ["#faq", t("nav.faq")]] as const;
  const H2 = "text-[clamp(1.7rem,1.1rem+2.6vw,2.9rem)] leading-[1.12] font-bold tracking-[-0.025em] text-balance";
  const LEAD = "text-base leading-relaxed text-pretty text-muted-foreground sm:text-lg";
  const SECTION = "scroll-mt-24 py-[clamp(3rem,7vw,6.5rem)]";
  const kicker = (text: string) => (
    <p className="mb-3 flex items-center gap-2.5 text-sm font-semibold text-primary"><span aria-hidden className="h-1 w-7 rounded-full bg-highlight" />{text}</p>
  );
  const cta = (
    <Button asChild size="lg" className="press group h-13 w-full rounded-full bg-highlight px-7 text-base font-bold text-highlight-foreground hover:bg-highlight/90 sm:w-auto">
      <Link href="/auth/sign-up" data-testid="home-cta">
        {t("hero.cta")}
        <ArrowLeft aria-hidden className="transition-transform duration-300 group-hover:-translate-x-1" />
      </Link>
    </Button>
  );

  return (
    <div className="flex min-h-svh flex-col overflow-x-clip bg-background text-foreground">
      <LandingMotion />
      <div aria-hidden className="page-progress fixed inset-x-0 top-0 z-40 h-1 bg-highlight" />
      <header className="sticky top-2 z-30 pt-2">
        <div className="wrap flex min-h-14 items-center justify-between gap-2 rounded-full border bg-card py-1.5 ps-3 pe-2 shadow-card sm:ps-5">
          <Link href="/" className="min-w-0 rounded-full max-[400px]:[&_.size-9]:hidden">
            <Logo />
          </Link>
          <nav className="hidden items-center gap-1 text-sm font-medium text-muted-foreground lg:flex" aria-label="ניווט ראשי">
            {nav.map(([href, label]) => <a key={href} href={href} className="inline-flex min-h-10 items-center rounded-full px-3.5 transition-colors hover:bg-accent hover:text-accent-foreground">{label}</a>)}
          </nav>
          <div className="shrink-0 [&_a]:h-10 [&_a]:rounded-full max-sm:[&_a]:px-3">
            <Suspense>
              <AuthButton />
            </Suspense>
          </div>
        </div>
      </header>

      <main id="main" className="flex-1">
        <section className="wrap pt-4">
          <div className="relative isolate overflow-hidden rounded-[1.9rem] bg-hero text-hero-foreground">
            <span aria-hidden className="orb -end-24 -top-32 -z-10 size-96 bg-[radial-gradient(circle,rgb(76_205_184/0.38),transparent_68%)]" />
            <span aria-hidden className="orb -start-28 -bottom-40 -z-10 size-[26rem] bg-[radial-gradient(circle,rgb(255_199_107/0.2),transparent_68%)]" />
            <div className="grid items-center gap-10 px-5 py-9 sm:p-12 lg:grid-cols-[1.15fr_0.85fr] lg:gap-14 lg:p-16">
              <div>
                <p className="mb-4 text-sm font-medium text-hero-foreground/80">{t("hero.eyebrow")}</p>
                <h1 className="text-[clamp(1.75rem,0.95rem+4.2vw,3.5rem)] leading-[1.06] font-bold tracking-[-0.03em]" data-testid="home-title" aria-label={t("hero.title")}>
                  {t("hero.title").split(" ").map((w, i) => (
                    <Fragment key={i}>
                      <span className="word-in" style={{ "--at": `${i * 0.07}s` } as CSSProperties}>{w === "לבד." ? <span className="text-highlight">{w}</span> : w}</span>{" "}
                      {w.endsWith(".") ? <br aria-hidden /> : null}
                    </Fragment>
                  ))}
                </h1>
                <p className="mt-5 max-w-xl text-base leading-relaxed text-pretty text-hero-foreground/85 sm:text-lg">{t("hero.subtitle")}</p>
                <div className="mt-7 flex flex-col gap-3 sm:flex-row sm:items-center">
                  {cta}
                  <Button asChild size="lg" variant="ghost" className="press h-13 rounded-full border border-hero-foreground/35 px-6 text-base font-semibold hover:bg-hero-foreground/10 hover:text-hero-foreground">
                    <a href="#how">{t("hero.ctaSecondary")}</a>
                  </Button>
                </div>
                <p className="mt-4 text-sm text-hero-foreground/75">{t("hero.fine")}</p>
              </div>
              <DayFills />
            </div>
          </div>
        </section>

        <section id="why" aria-labelledby="before-title" className={`wrap ${SECTION}`}>
          <div className="max-w-2xl space-y-4">
            <h2 id="before-title" className={H2}>{t("before.title")}</h2>
            <p className={LEAD}>{t("before.subtitle")}</p>
          </div>
          <div className="mt-8 hidden grid-cols-2 gap-4 px-6 text-sm font-semibold md:grid"><p className="text-muted-foreground">{t("before.old")}</p><p className="text-primary">{t("before.new")}</p></div>
          <ul data-scene className="mt-6 grid gap-3 md:mt-3">
            {rows.map((r, i) => (
              <li key={r.old} style={nth(i * 2)} className="s-rise grid overflow-hidden rounded-[1.4rem] border bg-card md:grid-cols-2">
                <p className="flex items-center gap-3 px-5 py-4 text-base text-muted-foreground sm:px-6"><X aria-hidden className="size-5 shrink-0" />{r.old}</p>
                <p className="s-wipe flex items-center gap-3 px-5 py-4 text-base font-semibold text-accent-foreground sm:px-6" style={nth(i * 2 + 3)}><Check aria-hidden className="s-pop size-5 shrink-0" />{r.new}</p>
              </li>
            ))}
          </ul>
        </section>

        <section aria-labelledby="why-title" className="border-y bg-card">
          <div className={`wrap grid gap-10 lg:grid-cols-[0.85fr_1.15fr] lg:gap-16 ${SECTION}`}>
            <div className="space-y-4 lg:sticky lg:top-28 lg:self-start">
              {kicker(t("why.eyebrow"))}
              <h2 id="why-title" className={H2}>{t("why.title")}</h2>
              <p className={LEAD}>{t("why.subtitle")}</p>
            </div>
            <ol className="grid gap-9">
              {pillars.map((p) => (
                <li key={p.code} data-scene className="grid grid-cols-[auto_1fr] gap-5 sm:gap-7">
                  <span aria-hidden className="s-pop min-w-[0.62em] text-center text-[clamp(2.6rem,7vw,4.2rem)] leading-none font-bold tracking-tighter text-primary">{Number(p.code)}</span>
                  <div className="s-side space-y-2 pt-1">
                    <h3 className="text-xl font-bold tracking-tight sm:text-2xl">{p.title}</h3>
                    <p className="text-base leading-relaxed text-muted-foreground">{p.body}</p>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section id="payments" aria-labelledby="pay-title" className={`wrap grid items-center gap-10 lg:grid-cols-2 lg:gap-16 ${SECTION}`}>
          <div data-scene>
            {kicker(t("pay.eyebrow"))}
            <h2 id="pay-title" className={H2}><span className="marker [--marker:60%] dark:[--marker:28%]">{t("pay.title")}</span></h2>
            <p className={`mt-4 ${LEAD}`}>{t("pay.subtitle")}</p>
            <ul className="mt-6 grid gap-3">
              {points.map((p, i) => <li key={p} style={nth(i * 2 + 4)} className="flex gap-3 text-base"><Check aria-hidden className="s-pop mt-1 size-5 shrink-0 text-primary" />{p}</li>)}
            </ul>
            <p className="mt-5 text-sm text-muted-foreground">{t("pay.fine")}</p>
          </div>
          <PaymentStory />
        </section>

        <section id="kinds" aria-labelledby="for-title" className="wrap">
          <div className="grid gap-6 rounded-[1.9rem] bg-accent p-6 text-accent-foreground sm:p-10 lg:grid-cols-2 lg:items-center">
            <div className="space-y-2">
              <h2 id="for-title" className="text-2xl font-bold tracking-tight text-balance sm:text-3xl">{t("for.title")}</h2>
              <p className="text-base leading-relaxed">{t("for.subtitle")}</p>
            </div>
            <ul data-scene className="flex flex-wrap gap-2.5 text-base font-semibold lg:justify-end" data-testid="home-kinds">
              {KIND_IDS.filter((k) => k !== "other").map((k, i) => <li key={k} style={nth(i)} className="s-rise rounded-full bg-card px-4 py-2 text-card-foreground">{BUSINESS_KINDS[k].label}</li>)}
            </ul>
          </div>
        </section>

        <section id="how" aria-labelledby="how-title" className={`wrap ${SECTION}`}>
          {kicker(t("how.eyebrow"))}
          <h2 id="how-title" className={H2}>{t("how.title")}</h2>
          <ol data-scene className="mt-10 grid md:grid-cols-3">
            {steps.map((s, i) => (
              <li key={s.title} className="relative grid grid-cols-[3rem_1fr] content-start gap-4 pb-10 last:pb-0 md:grid-cols-1 md:pb-0 md:pe-8">
                {i < steps.length - 1 ? (
                  <span aria-hidden className="absolute start-[1.4375rem] top-0 h-full w-0.5 bg-border md:start-0 md:top-[1.4375rem] md:h-0.5 md:w-full">
                    <span className="s-drop block h-full bg-primary md:hidden" style={nth(i * 7 + 2, { "--len": 6 })} />
                    <span className="s-line hidden h-full bg-primary md:block" style={nth(i * 7 + 2, { "--len": 6 })} />
                  </span>
                ) : null}
                <span aria-hidden style={nth(i * 7)} className="s-pop z-10 flex size-12 items-center justify-center rounded-full bg-primary text-lg font-bold text-primary-foreground ring-8 ring-background">{i + 1}</span>
                <div className="s-side space-y-1.5" style={nth(i * 7)}>
                  <h3 className="text-xl font-bold tracking-tight">{s.title}</h3>
                  <p className="text-base leading-relaxed text-muted-foreground">{s.body}</p>
                </div>
              </li>
            ))}
          </ol>
        </section>

        <section id="capabilities" aria-labelledby="features-title" className="border-y bg-card">
          <div className={`wrap ${SECTION}`}>
            <h2 id="features-title" className={H2}>{t("features.title")}</h2>
            <ul data-scene className="mt-9 grid gap-x-10 gap-y-8 sm:grid-cols-2 lg:grid-cols-3">
              {features.map((f, i) => {
                const Icon = ICONS[i % ICONS.length];
                return (
                  <li key={f.title} style={nth(i)} className="s-rise flex gap-4">
                    <Icon aria-hidden className="s-pop mt-0.5 size-6 shrink-0 text-primary" />
                    <div className="space-y-1">
                      <h3 className="text-lg font-bold">{f.title}</h3>
                      <p className="text-base leading-relaxed text-muted-foreground">{f.body}</p>
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        </section>

        <section id="faq" aria-labelledby="faq-title" className={`wrap grid items-start gap-8 lg:grid-cols-[0.6fr_1.4fr] ${SECTION}`}>
          <h2 id="faq-title" className={H2}>{t("faq.title")}</h2>
          <div className="divide-y rounded-[1.4rem] border bg-card px-5 sm:px-7">
            {faq.map((f) => (
              <details key={f.q} name="faq" className="faq group">
                <summary className="flex min-h-16 cursor-pointer list-none items-center justify-between gap-4 py-3 text-base font-bold sm:text-lg [&::-webkit-details-marker]:hidden">
                  <span>{f.q}</span>
                  <ChevronDown className="size-5 shrink-0 text-primary transition-transform duration-300 group-open:rotate-180" aria-hidden />
                </summary>
                <p className="pb-5 text-base leading-relaxed text-muted-foreground">{f.a}</p>
              </details>
            ))}
          </div>
        </section>

        <section data-scene className="wrap pb-10">
          <div className="relative isolate overflow-hidden rounded-[1.9rem] bg-hero px-5 py-14 text-center text-hero-foreground sm:p-16">
            <span aria-hidden className="orb -top-40 start-1/4 -z-10 size-96 bg-[radial-gradient(circle,rgb(255_199_107/0.2),transparent_68%)]" />
            <h2 className={`s-rise mx-auto max-w-2xl ${H2}`}>{t("final.title")}</h2>
            <p className="mx-auto mt-4 max-w-md text-base text-balance text-hero-foreground/85 sm:text-lg">{t("final.subtitle")}</p>
            <div className="mt-7 flex flex-col items-center justify-center gap-3 sm:flex-row">
              <Button asChild size="lg" className="press group h-13 w-full rounded-full bg-highlight px-7 text-base font-bold text-highlight-foreground hover:bg-highlight/90 sm:w-auto">
                <Link href="/auth/sign-up">{t("final.cta")}<ArrowLeft aria-hidden className="transition-transform duration-300 group-hover:-translate-x-1" /></Link>
              </Button>
              <Button asChild size="lg" variant="ghost" className="press h-13 w-full rounded-full border border-hero-foreground/35 px-6 text-base font-semibold hover:bg-hero-foreground/10 hover:text-hero-foreground sm:w-auto">
                <Link href="/auth/login">{t("final.login")}</Link>
              </Button>
            </div>
            <p className="mt-4 text-sm text-hero-foreground/75">{t("final.fine")}</p>
          </div>
        </section>
      </main>

      <footer className="flex items-center justify-center gap-4 border-t py-5">
        <ThemeSwitcher />
      </footer>
      <LegalFooter />
    </div>
  );
}
