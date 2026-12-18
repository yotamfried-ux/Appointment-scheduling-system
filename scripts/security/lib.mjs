// Manual security checks against a LOCAL throw-away copy (see docs/evidence/security-pentest-2026-10-21.md).
// Never point this at production. Uses Firebase Identity Platform (tenant-scoped) + Tori session cookie.
import { Pool } from "pg";

export const BASE = process.env.SEC_BASE ?? "http://127.0.0.1:3100";
export const FIREBASE_API_KEY = process.env.NEXT_PUBLIC_FIREBASE_API_KEY;
export const FIREBASE_TENANT_ID = process.env.FIREBASE_TENANT_ID_TORI ?? process.env.NEXT_PUBLIC_FIREBASE_TENANT_ID_TORI;
export const DATABASE_URL = process.env.DATABASE_URL ?? process.env.CLOUD_SQL_DATABASE_URL;
export const PASS = "Scan-Account-Pass-2026-xK9";

export async function signInWithIdentityToolkit(email, password) {
  if (!FIREBASE_API_KEY || !FIREBASE_TENANT_ID) {
    throw new Error("NEXT_PUBLIC_FIREBASE_API_KEY and FIREBASE_TENANT_ID_TORI are required.");
  }
  const r = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${encodeURIComponent(FIREBASE_API_KEY)}`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email,
        password,
        tenantId: FIREBASE_TENANT_ID,
        returnSecureToken: true,
      }),
    },
  );
  const body = await r.json();
  if (!r.ok || !body.idToken) {
    throw new Error(body?.error?.message ?? `Sign-in failed (${r.status})`);
  }
  return body;
}

export async function exchangeSessionCookie(idToken) {
  const r = await fetch(`${BASE}/api/auth/session`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ idToken }),
  });
  const body = await r.json().catch(() => ({}));
  if (!r.ok || !body.ok) {
    throw new Error(`Session exchange failed (${r.status}): ${JSON.stringify(body)}`);
  }
  const setCookie = r.headers.get("set-cookie") ?? "";
  const cookie = setCookie.split(";")[0];
  return { cookie, userId: body.userId };
}

export async function login(label) {
  const email = `${label}@scan.example.com`;
  const signedIn = await signInWithIdentityToolkit(email, PASS);
  const { cookie, userId } = await exchangeSessionCookie(signedIn.idToken);
  return {
    cookie,
    token: signedIn.idToken,
    user: { id: userId, firebaseUid: signedIn.localId, email },
  };
}

export function createPgPool(connectionString = DATABASE_URL) {
  if (!connectionString) throw new Error("DATABASE_URL or CLOUD_SQL_DATABASE_URL is required.");
  return new Pool({ connectionString });
}

export async function req(path, { method = "GET", cookie, headers = {}, body, raw } = {}) {
  const h = { ...(cookie ? { cookie } : {}), ...headers };
  if (body !== undefined && !raw) h["content-type"] ??= "application/json";
  const r = await fetch(BASE + path, {
    method,
    headers: h,
    body: body === undefined ? undefined : raw ? body : JSON.stringify(body),
    redirect: "manual",
  });
  const t = await r.text();
  let j;
  try {
    j = JSON.parse(t);
  } catch {
    /* non-JSON body */
  }
  return { s: r.status, h: r.headers, t, j };
}

export const results = [];
export function check(name, ok, detail = "") {
  results.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? " — " + detail : ""}`);
}
