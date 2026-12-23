import { PayPage } from "@/app/pay/pay-page";

// The customer is back from the provider. Coming back proves nothing: the page asks the server, and the server asks the provider.
export const dynamic = "force-dynamic";
export const metadata = { title: "בדיקת התשלום", robots: { index: false, follow: false }, referrer: "no-referrer" as const };

export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  return <PayPage token={(await params).token} returned />;
}
