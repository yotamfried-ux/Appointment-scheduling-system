/**
 * Content-Security-Policy builder (docs/05 §5.5).
 * Pure function so it can be unit tested without a Next.js runtime.
 */
export interface CspOptions {
  nonce: string;
  isDev?: boolean;
  /** Optional external API origin allowed in connect-src */
  apiOrigin?: string;
  /** Additional exact origins allowed in connect-src (e.g., Identity Platform endpoints) */
  extraConnectOrigins?: string[];
}

export function buildCsp({ nonce, isDev = false, apiOrigin, extraConnectOrigins }: CspOptions): string {
  const connect = ["'self'"];
  if (apiOrigin) {
    const url = new URL(apiOrigin);
    connect.push(url.origin);
    connect.push(`${url.protocol === "https:" ? "wss:" : "ws:"}//${url.host}`);
  }
  if (extraConnectOrigins) {
    for (const origin of extraConnectOrigins) {
      connect.push(new URL(origin).origin);
    }
  }
  if (isDev) connect.push("ws://localhost:*", "http://127.0.0.1:*");

  const directives: Record<string, string[]> = {
    "default-src": ["'self'"],
    "script-src": ["'self'", `'nonce-${nonce}'`, "'strict-dynamic'", ...(isDev ? ["'unsafe-eval'"] : [])],
    "style-src": ["'self'", `'nonce-${nonce}'`],
    // React renders style="" attributes; blocking them breaks layout libraries.
    // Accepted trade-off, scoped to attributes only (not <style> elements).
    "style-src-attr": ["'unsafe-inline'"],
    "img-src": ["'self'", "blob:", "data:"],
    "font-src": ["'self'"],
    "connect-src": connect,
    "object-src": ["'none'"],
    "base-uri": ["'self'"],
    "form-action": ["'self'"],
    "frame-ancestors": ["'none'"],
  };

  const parts = Object.entries(directives).map(([k, v]) => `${k} ${v.join(" ")}`);
  if (!isDev) parts.push("upgrade-insecure-requests");
  return parts.join("; ");
}

export function generateNonce(): string {
  return btoa(crypto.randomUUID());
}
