import { z } from "zod";
import { PROVIDERS } from "@/modules/payments/catalog";

const key = z.string().trim().min(1).max(500).regex(/^[\x21-\x7e]+$/);
const digits = z.string().trim().regex(/^\d{1,18}$/);
export const FixedLink = z
  .string()
  .trim()
  .max(500)
  .refine((v) => {
    try {
      const u = new URL(v);
      return u.protocol === "https:" && !u.username && !u.password && u.hostname.includes(".");
    } catch {
      return false;
    }
  });
export const DocKind = z.enum(["receipt", "invoice_receipt"]);

/** Keys arrive once and never go back to the browser. `keys` may be left out to keep the saved ones (changing only the document kind). */
export const ConnectionInput = z.discriminatedUnion("provider", [
  z.object({ provider: z.literal("link"), url: FixedLink }),
  z.object({ provider: z.literal("sumit"), docKind: DocKind, keys: z.object({ companyId: digits, apiKey: key }).optional() }),
  z.object({ provider: z.literal("grow"), docKind: DocKind, keys: z.object({ userId: key, pageCode: key, apiKey: key.optional() }).optional() }),
  z.object({ provider: z.literal("morning"), docKind: DocKind, keys: z.object({ apiKeyId: key, secret: key, pluginId: key.optional() }).optional() }),
  z.object({ provider: z.literal("icount"), docKind: DocKind, keys: z.object({ token: key, paypageId: digits }).optional() }),
  z.object({ provider: z.literal("fake"), docKind: DocKind, keys: z.object({ apiKey: key }).optional() }),
]);
export type ConnectionInput = z.infer<typeof ConnectionInput>;

export const OptionsInput = z.object({ sendLink: z.boolean(), deposit: z.boolean(), depositNis: z.number().min(1).max(10_000), autoDocument: z.boolean() });

const nis = z.number().positive().max(100_000).refine((n) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6);
export const PaymentRequestBody = z.object({ appointmentId: z.uuid(), method: z.enum(["link", "cash", "bank_transfer", "pos"]), amountNis: nis });
export const PaymentMarkBody = z.object({ paid: z.boolean() });
export const PackageSellBody = z.object({ name: z.string().trim().min(1).max(80), uses: z.number().int().min(1).max(200), priceNis: nis, method: z.enum(["link", "cash", "bank_transfer", "pos"]) });
export const PunchBody = z.object({ packageId: z.uuid(), appointmentId: z.uuid() });
export const PaymentToken = z.string().regex(/^[0-9a-f]{64}$/);

export const isPublicProvider = (p: string) => PROVIDERS.some((x) => x.id === p);
