import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { isPreviewEnvironment, isPreviewWithoutDb } from "@/lib/preview-isolation";
import { createClient } from "@/lib/db/server";
import { systemDb } from "@/platform/system-db";
import { NextRequest } from "next/server";
import { proxy } from "@/proxy";

describe("Preview Isolation & Protection", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env = { ...originalEnv };
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  describe("isPreviewEnvironment", () => {
    it("returns true when APP_ENV is 'preview'", () => {
      process.env.APP_ENV = "preview";
      expect(isPreviewEnvironment()).toBe(true);
    });
    it("returns false otherwise", () => {
      delete process.env.APP_ENV;
      expect(isPreviewEnvironment()).toBe(false);
    });
  });

  describe("isPreviewWithoutDb", () => {
    it("returns true in preview when CLOUD_SQL_DATABASE_URL is missing or local", () => {
      process.env.APP_ENV = "preview";
      delete process.env.CLOUD_SQL_DATABASE_URL;
      expect(isPreviewWithoutDb()).toBe(true);
      process.env.CLOUD_SQL_DATABASE_URL = "postgresql://postgres:pw@localhost:5432/tori_db";
      expect(isPreviewWithoutDb()).toBe(true);
    });
    it("returns false in preview with a dedicated remote database URL", () => {
      process.env.APP_ENV = "preview";
      process.env.CLOUD_SQL_DATABASE_URL = "postgresql://app:pw@10.0.0.10:5432/tori_preview";
      expect(isPreviewWithoutDb()).toBe(false);
    });
  });

  describe("fail-closed DB helpers", () => {
    it("createClient rejects in isolated preview", async () => {
      process.env.APP_ENV = "preview";
      delete process.env.CLOUD_SQL_DATABASE_URL;
      await expect(createClient()).rejects.toThrow("Database is disabled in this Preview environment");
    });
    it("createClient and systemDb fail closed when DATABASE_URL is missing outside preview", async () => {
      process.env.APP_ENV = "production";
      delete process.env.DATABASE_URL;
      delete process.env.CLOUD_SQL_DATABASE_URL;
      await expect(createClient()).rejects.toThrow("system-db is not configured");
      expect(() => systemDb()).toThrow("system-db is not configured");
    });
    it("createClient and systemDb return pg-backed client with Firebase auth adapter", async () => {
      process.env.APP_ENV = "production";
      process.env.DATABASE_URL = "postgresql://tori_app:pw@/tori_db?host=/cloudsql/d2r-management:us-central1:d2r-shared-pg";
      const client = await createClient();
      expect(typeof client.from).toBe("function");
      expect(typeof systemDb().from).toBe("function");
      const userRes = await client.auth.getUser();
      expect(userRes.error).toBeNull();
      expect(userRes.data?.user).toBeNull();
    });
  });

  describe("proxy middleware in isolated preview", () => {
    beforeEach(() => {
      process.env.APP_ENV = "preview";
      delete process.env.CLOUD_SQL_DATABASE_URL;
    });
    it("blocks business/data API routes with 503", async () => {
      const req = new NextRequest("https://turim.d2ryf.com/api/owner/appointments");
      const res = await proxy(req);
      expect(res.status).toBe(503);
    });
    it("rewrites page requests to /preview-mode", async () => {
      const req = new NextRequest("https://turim.d2ryf.com/dashboard");
      const res = await proxy(req);
      expect(res.headers.get("x-middleware-rewrite")).toContain("/preview-mode");
    });
    it("allows static informational legal pages through without a database host in CSP", async () => {
      const req = new NextRequest("https://turim.d2ryf.com/privacy");
      const res = await proxy(req);
      expect(res.headers.get("x-middleware-rewrite")).toBeNull();
      const csp = res.headers.get("content-security-policy");
      expect(csp).toBeDefined();
      expect(csp).not.toMatch(/sql|postgres/i);
    });
  });
});
