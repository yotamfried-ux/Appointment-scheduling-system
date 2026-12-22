import { WebhookVerificationError, type BillingPort } from "@/modules/billing/ports";
import { openSubscriptionPage } from "@/modules/billing/sumit";

/** The platform's own SUMIT account. SUMIT signs no webhook, so none is accepted: every payment is confirmed by reading it from SUMIT (modules/billing/sumit.ts). */
export function sumitBillingAdapter(): BillingPort {
  return {
    name: "sumit",
    async createCheckout({ businessId, planId, customerEmail }) {
      return { kind: "redirect", url: await openSubscriptionPage(businessId, planId, customerEmail) };
    },
    async createPortal() {
      return null; // cancelling, resuming and changing plan are on our own page
    },
    parseWebhook() {
      throw new WebhookVerificationError("sumit payments are confirmed by reading, not by webhook");
    },
  };
}
