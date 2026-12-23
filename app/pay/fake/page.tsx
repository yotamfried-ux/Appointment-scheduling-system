import { notFound, redirect } from "next/navigation";
import { Button } from "@/components/ui/button";
import { isProductionLike } from "@/lib/env";
import { fakePay } from "@/modules/payments/adapters/fake";
import { paymentById } from "@/modules/payments/system";
import { z } from "zod";

export const dynamic = "force-dynamic";
export const metadata = { title: "דף תשלום (דמה)", robots: { index: false, follow: false } };

const Query = z.object({ ref: z.uuid(), back: z.string() });

// The provider's hosted page, simulated. Not in production.
export default async function FakeProviderPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  if (isProductionLike()) notFound();
  const q = Query.safeParse(await searchParams);
  const p = q.success ? await paymentById(q.data.ref) : null;
  if (!q.success || !p) notFound();
  const back = `/pay/${p.token}/done`;
  async function pay() {
    "use server";
    if (isProductionLike() || !p) return;
    fakePay(p.id, p.amountCents);
    redirect(back);
  }
  return (
    <main id="main" className="mx-auto grid min-h-svh max-w-sm content-center gap-4 px-4 text-center" data-testid="fake-provider">
      <h1 className="text-xl font-bold">ספק תשלומים לדוגמה</h1>
      <p><span className="whitespace-nowrap">{p.amountCents / 100}{"\u00a0₪"}</span></p>
      <form action={pay}><Button type="submit" className="h-11 w-full" data-testid="fake-pay">תשלום</Button></form>
      <a href={back} className="text-sm underline" data-testid="fake-back">חזרה בלי לשלם</a>
    </main>
  );
}
