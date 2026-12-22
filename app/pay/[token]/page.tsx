import { PayPage } from "@/app/pay/pay-page";

// The link in the message. Opening it only shows the details; the provider's page opens when the customer presses the button (POST).
export const dynamic = "force-dynamic";
export const metadata = { title: "תשלום", robots: { index: false, follow: false }, referrer: "no-referrer" as const };

export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  return <PayPage token={(await params).token} />;
}
