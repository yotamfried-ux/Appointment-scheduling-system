import "server-only";
import { ProviderError } from "@/modules/payments/ports";

export type Json = Record<string, unknown>;
export const obj = (v: unknown): Json => (v && typeof v === "object" && !Array.isArray(v) ? (v as Json) : {});
export const list = (v: unknown): Json[] => (Array.isArray(v) ? v.map(obj) : []);
export const str = (v: unknown): string => (typeof v === "string" ? v.trim() : typeof v === "number" ? String(v) : "");
/** Money from a provider, in whole agorot. NaN when it is not a number. */
export const cents = (v: unknown): number => Math.round(Number(typeof v === "string" ? v.replace(/,/g, "") : v) * 100);
export const shekels = (c: number) => Math.round(c) / 100;
export const localPhone = (p: string) => p.replace(/^\+?972/, "0").replace(/\D/g, "");
/** Provider links are shown to people and opened in their browser: https only. */
export function httpsUrl(v: unknown): string | undefined {
  try {
    const u = new URL(str(v));
    return u.protocol === "https:" && !u.username ? u.href : undefined;
  } catch {
    return undefined;
  }
}
export const needUrl = (v: unknown) => {
  const u = httpsUrl(v);
  if (!u) throw new ProviderError("unavailable", "הספק לא החזיר קישור תשלום.");
  return u;
};

/** One call to a provider. Errors never carry the request (it holds the merchant's keys). */
export async function call(url: string, init: { method?: string; headers?: Record<string, string>; json?: unknown; form?: Record<string, string> } = {}): Promise<unknown> {
  let body: BodyInit | undefined;
  const headers: Record<string, string> = { Accept: "application/json", ...init.headers };
  if (init.json !== undefined) {
    body = JSON.stringify(init.json);
    headers["Content-Type"] = "application/json";
  } else if (init.form) {
    const f = new FormData();
    Object.entries(init.form).forEach(([k, v]) => f.append(k, v));
    body = f;
  }
  let res: Response;
  try {
    res = await fetch(url, { method: init.method ?? (body ? "POST" : "GET"), headers, body, redirect: "error", signal: AbortSignal.timeout(12_000), cache: "no-store" });
  } catch {
    throw new ProviderError("unavailable", "הספק לא ענה בזמן.");
  }
  const text = await res.text().catch(() => "");
  let data: unknown = null;
  try {
    data = JSON.parse(text);
  } catch {
    // some providers answer HTML on a wrong address or when they are down
  }
  if (res.status === 401 || res.status === 403) throw new ProviderError("auth", "הספק דחה את המפתחות.");
  if (res.status >= 500 || data === null) throw new ProviderError("unavailable", "הספק אינו זמין כרגע.");
  if (!res.ok) {
    const d = obj(data);
    throw new ProviderError("rejected", str(d.errorMessage) || str(d.message) || str(d.reason) || "הספק דחה את הבקשה.");
  }
  return data;
}
