import "server-only";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { isProductionLike } from "@/lib/env";

// The merchant's API keys at rest: AES-256-GCM (spec §2). The key lives outside the database, and each ciphertext is bound (AAD) to its business and provider,
// so a row copied to another business does not decrypt.
const DEV_KEY = Buffer.alloc(32, 7).toString("base64");

function key(name: "PAYMENTS_ENCRYPTION_KEY" | "PAYMENTS_ENCRYPTION_KEY_PREVIOUS"): Buffer | null {
  const raw = process.env[name] || (name === "PAYMENTS_ENCRYPTION_KEY" && !isProductionLike() ? DEV_KEY : "");
  if (!raw) return null;
  const k = Buffer.from(raw, "base64");
  if (k.length !== 32) throw new Error(`${name} must be 32 bytes, base64`);
  return k;
}

export const paymentsEncryptionReady = () => {
  try {
    return key("PAYMENTS_ENCRYPTION_KEY") !== null;
  } catch {
    return false;
  }
};

const aad = (businessId: string, provider: string) => Buffer.from(`tori:payments:${businessId}:${provider}`);

export function sealCredentials(businessId: string, provider: string, value: Record<string, string>): string {
  const k = key("PAYMENTS_ENCRYPTION_KEY");
  if (!k) throw new Error("PAYMENTS_ENCRYPTION_KEY is required");
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", k, iv);
  c.setAAD(aad(businessId, provider));
  const body = Buffer.concat([c.update(JSON.stringify(value), "utf8"), c.final()]);
  return ["v1", iv.toString("base64url"), c.getAuthTag().toString("base64url"), body.toString("base64url")].join(".");
}

export function openCredentials(businessId: string, provider: string, sealed: string): Record<string, string> {
  const [v, iv, tag, body] = sealed.split(".");
  if (v !== "v1" || !iv || !tag || !body) throw new Error("payment credentials are unreadable");
  for (const name of ["PAYMENTS_ENCRYPTION_KEY", "PAYMENTS_ENCRYPTION_KEY_PREVIOUS"] as const) {
    const k = key(name);
    if (!k) continue;
    try {
      const d = createDecipheriv("aes-256-gcm", k, Buffer.from(iv, "base64url"), { authTagLength: 16 });
      d.setAAD(aad(businessId, provider));
      d.setAuthTag(Buffer.from(tag, "base64url"));
      return JSON.parse(Buffer.concat([d.update(Buffer.from(body, "base64url")), d.final()]).toString("utf8")) as Record<string, string>;
    } catch {
      // wrong key: try the previous one (rotation)
    }
  }
  throw new Error("payment credentials cannot be decrypted");
}
