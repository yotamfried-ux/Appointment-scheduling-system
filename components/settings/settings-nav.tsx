"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";

const ITEMS = [
  { href: "/settings/services", key: "services" },
  { href: "/settings/hours", key: "hours" },
  { href: "/settings/team", key: "team" },
  { href: "/settings/booking", key: "booking" },
  { href: "/settings/payments", key: "payments" },
  { href: "/settings/billing", key: "billing" },
  { href: "/settings/account", key: "account" },
] as const;

/** Section tabs for owner settings. A real <nav> of links (not ARIA tabs): each section is its own page. */
export function SettingsNav() {
  const t = useTranslations("settings.nav");
  const path = usePathname();
  return (
    <nav aria-label={t("label")}>
      <ul className="grid grid-cols-3 gap-1.5 rounded-xl border bg-card p-1.5 min-[420px]:grid-cols-4 sm:flex sm:flex-wrap">
        {ITEMS.map((i) => {
          const active = path === i.href;
          return (
            <li key={i.href} className="max-[419px]:last:col-span-3">
              <Link
                href={i.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex min-h-11 items-center justify-center rounded-md px-2 text-center text-sm leading-tight font-medium transition-colors sm:px-4",
                  active ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-accent hover:text-accent-foreground",
                )}
              >
                {t(i.key)}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
