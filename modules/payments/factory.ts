import "server-only";
import { isProductionLike } from "@/lib/env";
import { fakeAdapter } from "@/modules/payments/adapters/fake";
import { growAdapter } from "@/modules/payments/adapters/grow";
import { icountAdapter } from "@/modules/payments/adapters/icount";
import { morningAdapter } from "@/modules/payments/adapters/morning";
import { sumitAdapter } from "@/modules/payments/adapters/sumit";
import { openCredentials } from "@/modules/payments/crypto";
import { ProviderError, type PaymentProviderAdapter } from "@/modules/payments/ports";

/** The adapter of one business, with its decrypted keys in memory only for this request. A fixed link has no adapter: there is nobody to ask. */
export function adapterFor(businessId: string, provider: string, ciphertext: string | null, settings: Record<string, unknown>): PaymentProviderAdapter {
  if (!ciphertext) throw new ProviderError("auth", "חיבור התשלומים אינו פעיל.");
  const k = openCredentials(businessId, provider, ciphertext);
  const docKind = settings.docKind === "invoice_receipt" ? "invoice_receipt" : "receipt";
  switch (provider) {
    case "sumit":
      return sumitAdapter({ companyId: k.companyId, apiKey: k.apiKey }, docKind);
    case "grow":
      return growAdapter({ userId: k.userId, pageCode: k.pageCode, apiKey: k.apiKey }, process.env.GROW_SANDBOX === "1" && !isProductionLike());
    case "morning":
      return morningAdapter({ apiKeyId: k.apiKeyId, secret: k.secret }, docKind, k.pluginId);
    case "icount":
      return icountAdapter({ token: k.token, paypageId: k.paypageId }, docKind);
    case "fake":
      if (!isProductionLike()) return fakeAdapter({ apiKey: k.apiKey });
  }
  throw new ProviderError("unsupported", "ספק לא נתמך.");
}
