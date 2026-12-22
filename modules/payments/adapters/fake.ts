import "server-only";
import { str } from "@/modules/payments/adapters/http";
import { ProviderError, type PaymentProviderAdapter } from "@/modules/payments/ports";

// Dev and tests only (refused in production). "Paying" is a page of ours; the state of that pretend provider lives in memory.
const state = ((globalThis as { __toriFakePay?: Map<string, number> }).__toriFakePay ??= new Map());
export const fakePay = (ref: string, amountCents: number) => void state.set(ref, amountCents);

export function fakeAdapter(k: { apiKey: string }): PaymentProviderAdapter {
  return {
    id: "fake",
    async testConnection() {
      if (k.apiKey === "bad") throw new ProviderError("auth", "המפתח נדחה.");
    },
    async createPaymentLink({ bookingId, links }) {
      return { paymentUrl: `${new URL(links.successUrl).origin}/pay/fake?ref=${bookingId}&back=${encodeURIComponent(links.successUrl)}`, ref: bookingId };
    },
    async handleWebhook(_p, known) {
      const paid = state.get(known.bookingId);
      return paid === undefined ? { bookingId: known.bookingId, paid: false } : { bookingId: known.bookingId, paid: true, amountCents: paid, transactionRef: `fake-${str(known.bookingId)}`, invoiceNumber: "F-1", invoiceUrl: "https://example.com/doc/F-1" };
    },
    async triggerInvoice() {
      return { invoiceNumber: "F-2", invoiceUrl: "https://example.com/doc/F-2" };
    },
  };
}
