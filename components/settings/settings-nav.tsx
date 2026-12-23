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
  { href: "/settings/security", key: "security" },
  { href: "/settings/account", key: "account" },
] as const;

/** Section tabs for owner settings. A real <nav> of links (not ARIA tabs): each section is its own page. */
export function SettingsNav() {
  const t = useTranslations("settings.nav");
  const path = usePathname();
  return (
    <nav aria-label={t("label")}>
      <ul className="grid grid-cols-4 gap-1 rounded-xl border bg-card p-1.5 sm:flex">
        {ITEMS.map((i) => {
          const active = path === i.href;
          return (
            <li key={i.href} className="sm:flex-auto">
              <Link
                href={i.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex h-full min-h-12 items-center justify-center rounded-md px-1 text-center text-[0.8125rem] leading-tight font-medium text-balance transition-colors sm:min-h-11 sm:px-2 sm:text-sm",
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
