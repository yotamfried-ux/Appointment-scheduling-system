import { PaymentsHub } from "@/app/settings/payments/payments-hub";
import { SettingsPage } from "@/components/settings/settings-page";
import { ownerPage } from "@/lib/auth/owner-page";
import { isProductionLike } from "@/lib/env";
import { paymentsEncryptionReady } from "@/modules/payments/crypto";
import { loadConnection } from "@/modules/payments/service";
import { whatsappReady } from "@/modules/payments/whatsapp";

export const metadata = { title: "הגדרות תשלומים וחשבוניות", robots: { index: false, follow: false } };

export default async function PaymentsPage() {
  const { ctx, email } = await ownerPage();
  const connection = await loadConnection(ctx);
  return (
    <SettingsPage email={email} title="הגדרות תשלומים וחשבוניות" description="לא חובה: היומן עובד במלואו גם בלי ספק. אם תחברו, הלקוחות ישלמו ישירות לחשבון שלכם, ותורי לא נוגעת בכסף ולא גובה עמלה." wide>
      <PaymentsHub initial={connection} canEdit={ctx.role === "owner" || ctx.role === "admin"} automaticWhatsapp={whatsappReady("balance")} keysReady={paymentsEncryptionReady()} allowFake={!isProductionLike()} />
    </SettingsPage>
  );
}
