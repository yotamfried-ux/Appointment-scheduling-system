import { getTranslations } from "next-intl/server";
import { MfaEnroll } from "@/app/settings/security/mfa-enroll";
import { SettingsPage } from "@/components/settings/settings-page";
import { requireUser } from "@/lib/auth/session";

export const metadata = { title: "אבטחת החשבון", robots: { index: false, follow: false } };

export default async function SecurityPage() {
  const t = await getTranslations("auth.mfa");
  const { supabase, claims } = await requireUser();
  const { data } = await supabase.auth.mfa.listFactors();
  const factors = (data?.totp ?? []).map((f) => ({
    id: f.id,
    friendlyName: (f as { friendly_name?: string }).friendly_name ?? "Authenticator app",
    createdAt: (f as { created_at?: string }).created_at,
  }));
  const email = String(claims.email ?? "");
  const emailVerified = Boolean(claims.email_verified);

  return (
    <SettingsPage email={email} title={t("settingsTitle")} description="הגנה נוספת על הכניסה לחשבון העסק.">
      <section className="rounded-lg border bg-card p-5 sm:p-6">
        <MfaEnroll
          initialFactors={factors}
          email={email}
          emailVerified={emailVerified}
        />
      </section>
    </SettingsPage>
  );
}
