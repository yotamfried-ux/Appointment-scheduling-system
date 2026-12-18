import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import type { DecodedIdToken } from "firebase-admin/auth";
import {
  assertTenantClaim,
  extractAalFromDecodedToken,
  verifySessionCookieTokenOnly,
  verifySessionCookieValue,
} from "@/lib/auth/firebase-session";
import { authErrorKey, isExistingAccount } from "@/lib/auth/errors";
import { assertEmailVerifiedForTotp } from "@/lib/auth/totp-client";
import { runInPgTransaction } from "@/lib/db/pg-client";

const EXPECTED_TENANT = "tori-a8dfz";

function makeDecodedToken(overrides: Partial<DecodedIdToken> = {}): DecodedIdToken {
  return {
    aud: "d2r-management",
    auth_time: Math.floor(Date.now() / 1000),
    exp: Math.floor(Date.now() / 1000) + 3600,
    iat: Math.floor(Date.now() / 1000),
    iss: "https://session.firebase.google.com/d2r-management",
    sub: "fb-uid-123",
    uid: "fb-uid-123",
    email: "owner@example.com",
    email_verified: true,
    firebase: {
      identities: { email: ["owner@example.com"] },
      sign_in_provider: "password",
      tenant: EXPECTED_TENANT,
    },
    ...overrides,
  } as DecodedIdToken;
}

describe("Firebase multi-tenant session cookie verification", () => {
  it("rejects tokens whose firebase.tenant does not match FIREBASE_TENANT_ID_TORI", async () => {
    const otherTenantToken = makeDecodedToken({
      firebase: {
        identities: { email: ["other@example.com"] },
        sign_in_provider: "password",
        tenant: "other-tenant-999",
      },
    });
    const noTenantToken = makeDecodedToken({
      firebase: {
        identities: { email: ["notenant@example.com"] },
        sign_in_provider: "password",
      },
    });

    expect(assertTenantClaim(otherTenantToken, EXPECTED_TENANT)).toBe(false);
    expect(assertTenantClaim(noTenantToken, EXPECTED_TENANT)).toBe(false);

    const syncSpy = vi.fn();
    const resOther = await verifySessionCookieValue("cookie-other", {
      expectedTenantId: EXPECTED_TENANT,
      verifySessionCookie: async () => otherTenantToken,
      syncUser: syncSpy,
    });
    expect(resOther).toBeNull();
    expect(syncSpy).not.toHaveBeenCalled();

    const resTokenOnly = await verifySessionCookieTokenOnly("cookie-no-tenant", {
      expectedTenantId: EXPECTED_TENANT,
      verifySessionCookie: async () => noTenantToken,
    });
    expect(resTokenOnly).toBeNull();
  });

  it("accepts a valid Tori-tenant session cookie, extracts aal1/aal2, and syncs app_users UUID", async () => {
    const totpToken = makeDecodedToken({
      firebase: {
        identities: { email: ["owner@example.com"] },
        sign_in_provider: "password",
        tenant: EXPECTED_TENANT,
        sign_in_second_factor: "totp",
      },
    });

    expect(extractAalFromDecodedToken(makeDecodedToken())).toBe("aal1");
    expect(extractAalFromDecodedToken(totpToken)).toBe("aal2");

    const verifySpy = vi.fn(async () => totpToken);
    const syncSpy = vi.fn(async () => ({
      id: "11111111-2222-3333-4444-555555555555",
      tenant_id: EXPECTED_TENANT,
      firebase_uid: "fb-uid-123",
      email: "owner@example.com",
      email_confirmed_at: "2026-12-17T00:00:00Z",
    }));

    const session = await verifySessionCookieValue("valid-cookie", {
      expectedTenantId: EXPECTED_TENANT,
      verifySessionCookie: verifySpy,
      syncUser: syncSpy,
    });

    expect(verifySpy).toHaveBeenCalledWith("valid-cookie", true);
    expect(syncSpy).toHaveBeenCalledWith({
      tenantId: EXPECTED_TENANT,
      firebaseUid: "fb-uid-123",
      email: "owner@example.com",
      emailVerified: true,
    });
    expect(session).not.toBeNull();
    expect(session?.appUserId).toBe("11111111-2222-3333-4444-555555555555");
    expect(session?.aal).toBe("aal2");
    expect(session?.jwt.aal).toBe("aal2");
    expect(session?.jwt.tenant).toBe(EXPECTED_TENANT);
  });

  it("treats missing, revoked, or expired session cookies as unauthenticated", async () => {
    expect(await verifySessionCookieValue("")).toBeNull();
    expect(await verifySessionCookieValue(null)).toBeNull();

    const revoked = await verifySessionCookieValue("revoked-cookie", {
      expectedTenantId: EXPECTED_TENANT,
      verifySessionCookie: async () => {
        throw Object.assign(new Error("Session revoked"), { code: "auth/session-cookie-revoked" });
      },
    });
    expect(revoked).toBeNull();
  });
});

describe("TOTP enrollment email_verified gate & Firebase error mapping", () => {
  it("blocks TOTP enrollment when emailVerified is false or user is null", () => {
    expect(() => assertEmailVerifiedForTotp(null)).toThrow();
    expect(() => assertEmailVerifiedForTotp({ emailVerified: false })).toThrow(/verified/i);
    try {
      assertEmailVerifiedForTotp({ emailVerified: false });
    } catch (err) {
      expect(authErrorKey(err)).toBe("email_not_confirmed");
    }
    expect(() => assertEmailVerifiedForTotp({ emailVerified: true })).not.toThrow();
  });

  it("maps Firebase auth error codes to safe i18n keys", () => {
    expect(authErrorKey({ code: "auth/invalid-credential" })).toBe("invalid_credentials");
    expect(authErrorKey({ code: "auth/totp-invalid-code" })).toBe("invalid_totp");
    expect(authErrorKey({ code: "auth/code-expired" })).toBe("otp_expired");
    expect(authErrorKey({ code: "auth/tenant-id-mismatch" })).toBe("tenant_mismatch");
    expect(authErrorKey({ code: "auth/too-many-requests" })).toBe("over_request_rate_limit");
    expect(authErrorKey({ code: "auth/email-already-in-use" })).toBe("user_already_exists");
    expect(isExistingAccount({ code: "auth/email-already-in-use" })).toBe(true);
  });
});

describe("pg-client transaction wrapper (RLS session GUCs)", () => {
  it("wraps authenticated queries in BEGIN -> set_config -> query -> COMMIT on one pooled client and releases it", async () => {
    const calls: { sql: string; params?: unknown[] }[] = [];
    const release = vi.fn();
    const fakeClient = {
      query: vi.fn(async (sql: string, params?: unknown[]) => {
        calls.push({ sql, params });
        return { rows: [{ id: "biz-1" }] };
      }),
      release,
    };
    const fakePool = { connect: vi.fn(async () => fakeClient as never) };

    const result = await runInPgTransaction(
      fakePool,
      { userId: "11111111-2222-3333-4444-555555555555", jwt: { sub: "11111111-2222-3333-4444-555555555555", aal: "aal2" } },
      (client) => client.query("SELECT id FROM public.businesses"),
    );

    expect(result.rows).toEqual([{ id: "biz-1" }]);
    expect(calls.map((c) => c.sql)).toEqual([
      "BEGIN",
      "SELECT set_config('app.current_user_id', $1, true), set_config('app.current_jwt', $2, true)",
      "SELECT id FROM public.businesses",
      "COMMIT",
    ]);
    expect(calls[1].params).toEqual([
      "11111111-2222-3333-4444-555555555555",
      JSON.stringify({ sub: "11111111-2222-3333-4444-555555555555", aal: "aal2" }),
    ]);
    expect(release).toHaveBeenCalledTimes(1);
  });

  it("clears settings to empty strings for unauthenticated calls", async () => {
    const calls: { sql: string; params?: unknown[] }[] = [];
    const release = vi.fn();
    const fakeClient = {
      query: vi.fn(async (sql: string, params?: unknown[]) => {
        calls.push({ sql, params });
        return { rows: [] };
      }),
      release,
    };
    const fakePool = { connect: vi.fn(async () => fakeClient as never) };

    await runInPgTransaction(fakePool, null, (client) => client.query("SELECT 1"));

    expect(calls[1].params).toEqual(["", ""]);
    expect(calls[calls.length - 1].sql).toBe("COMMIT");
    expect(release).toHaveBeenCalledTimes(1);
  });

  it("rolls back and releases the pooled client when the query throws", async () => {
    const calls: string[] = [];
    const release = vi.fn();
    const fakeClient = {
      query: vi.fn(async (sql: string) => {
        calls.push(sql);
        if (sql.startsWith("INSERT")) {
          throw Object.assign(new Error("new row violates row-level security policy"), { code: "42501" });
        }
        return { rows: [] };
      }),
      release,
    };
    const fakePool = { connect: vi.fn(async () => fakeClient as never) };

    await expect(
      runInPgTransaction(
        fakePool,
        { userId: "11111111-2222-3333-4444-555555555555", jwt: { aal: "aal1" } },
        (client) => client.query("INSERT INTO public.services VALUES ('bad')"),
      ),
    ).rejects.toThrow(/row-level security/i);

    expect(calls).toEqual([
      "BEGIN",
      "SELECT set_config('app.current_user_id', $1, true), set_config('app.current_jwt', $2, true)",
      "INSERT INTO public.services VALUES ('bad')",
      "ROLLBACK",
    ]);
    expect(release).toHaveBeenCalledTimes(1);
  });
});

describe("RLS migration & SQL isolation test contract", () => {
  const migPath = join(__dirname, "../../supabase/migrations/20261217000000_firebase_auth_and_rls.sql");
  const testSqlPath = join(__dirname, "../../supabase/tests/database/350_firebase_rls_isolation.sql");

  it("defines app_users, auth.users view, auth.uid/auth.jwt GUCs, FKs, FORCE RLS, and tori_app/tori_service policies", () => {
    const sql = readFileSync(migPath, "utf8");
    expect(sql).toContain("CREATE TABLE IF NOT EXISTS public.app_users");
    expect(sql).toContain("UNIQUE (tenant_id, firebase_uid)");
    expect(sql).toContain("CREATE OR REPLACE VIEW auth.users AS");
    expect(sql).toContain("current_setting('app.current_user_id', true)");
    expect(sql).toContain("current_setting('app.current_jwt', true)");
    expect(sql).toContain("FORCE ROW LEVEL SECURITY");
    expect(sql).toContain("FOR ALL TO tori_service USING (true) WITH CHECK (true)");
    const nonCommentSql = sql
      .split(/\r?\n/)
      .filter((line) => !line.trim().startsWith("--"))
      .join("\n");
    expect(nonCommentSql).not.toMatch(/\bBYPASSRLS\b/i);
  });

  it("includes cross-tenant RLS isolation assertions (user A vs biz B, INSERT rejection, platform_admins)", () => {
    const sql = readFileSync(testSqlPath, "utf8");
    expect(sql).toContain("SET LOCAL ROLE tori_app");
    expect(sql).toContain("app.current_user_id");
    expect(sql).toContain("public.platform_admins");
    expect(sql).toContain("WHEN insufficient_privilege THEN");
    expect(sql).toContain("ISOLATION_TEST_CLEAN_ROLLBACK");
  });

  it.skipIf(!process.env.TORI_RLS_TEST_DB_URL)(
    "executes cross-tenant RLS isolation DO block against PostgreSQL when TORI_RLS_TEST_DB_URL is configured",
    async () => {
      const { Pool } = await import("pg");
      const pool = new Pool({ connectionString: process.env.TORI_RLS_TEST_DB_URL });
      try {
        const sql = readFileSync(testSqlPath, "utf8");
        await expect(pool.query(sql)).resolves.toBeDefined();
      } finally {
        await pool.end();
      }
    },
  );
});
