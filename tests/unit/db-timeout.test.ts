import { createServer, type Server } from "node:net";
import type { AddressInfo } from "node:net";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { runInPgTransaction } from "@/lib/db/pg-client";
import { DbUnavailableError, dbTiming, dbWasUnavailable, runInDbScope, withDbDeadline } from "@/platform/db-timeout";

vi.mock("server-only", () => ({}));
vi.hoisted(() => { process.env.DB_TIMEOUT_MS = "400"; });

const never = (signal: AbortSignal) => new Promise<never>((_, reject) => signal.addEventListener("abort", () => reject(new Error("gave up"))));

describe("database deadline (OPS-03)", () => {
  it("work that never finishes fails at the deadline and marks the request as unavailable", async () => {
    await runInDbScope(async () => {
      await expect(withDbDeadline(never, undefined, 100)).rejects.toBeInstanceOf(DbUnavailableError);
      expect(dbWasUnavailable()).toBe(true);
      expect(dbTiming()).toMatchObject({ calls: 1 });
    });
  });
  it("a refused connection counts the same way; a refused query does not", async () => {
    await runInDbScope(async () => {
      const denied = Object.assign(new Error("permission denied"), { code: "42501" });
      await expect(withDbDeadline(() => Promise.reject(denied))).rejects.toBe(denied);
      expect(dbWasUnavailable()).toBe(false);
      await expect(withDbDeadline(() => Promise.reject(Object.assign(new Error("x"), { code: "ECONNREFUSED" })))).rejects.toBeInstanceOf(DbUnavailableError);
      expect(dbWasUnavailable()).toBe(true);
    });
  });
  it("the mark belongs to ONE request: another request in flight is not affected", async () => {
    const [a, b] = await Promise.all([
      runInDbScope(async () => { await withDbDeadline(never, undefined, 50).catch(() => undefined); return dbWasUnavailable(); }),
      runInDbScope(async () => { await withDbDeadline(async () => 1); return dbWasUnavailable(); }),
    ]);
    expect([a, b]).toEqual([true, false]);
  });
  it("a caller that aborts on purpose is not reported as an outage", async () => {
    await runInDbScope(async () => {
      const c = new AbortController();
      setTimeout(() => c.abort(), 20);
      await expect(withDbDeadline(never, c.signal, 5000)).rejects.not.toBeInstanceOf(DbUnavailableError);
      expect(dbWasUnavailable()).toBe(false);
    });
  });
});

// A server that accepts the connection and never answers: exactly what a frozen database looks like to the real client.
describe("the application's own database client against a frozen server", () => {
  let hang: Server;
  let pool: Pool;
  beforeAll(async () => {
    hang = createServer(() => undefined);
    await new Promise<void>((r) => hang.listen(0, "127.0.0.1", r));
    pool = new Pool({ host: "127.0.0.1", port: (hang.address() as AddressInfo).port, user: "x", database: "x", max: 1 });
  });
  afterAll(() => { hang.close(); });

  it("gives up by itself, without a signal from the caller", async () => {
    await expect(runInPgTransaction(pool, null, (c) => c.query("select 1"))).rejects.toBeInstanceOf(DbUnavailableError);
  }, 12_000);
});

describe("a connection that hangs in the middle of a statement", () => {
  it("is closed, not returned to the pool, and no ROLLBACK waits behind it", async () => {
    const release = vi.fn();
    const query = vi.fn((sql: string) => (sql === "hang" ? new Promise(() => undefined) : Promise.resolve({ rows: [] })));
    const c = new AbortController();
    setTimeout(() => c.abort(), 20);
    const fake = { connect: async () => ({ query, release }) } as unknown as Pool;
    await expect(runInPgTransaction(fake, null, (cl) => cl.query("hang"), c.signal)).rejects.toThrow();
    expect(release).toHaveBeenCalledExactlyOnceWith(true);
    expect(query.mock.calls.map(([q]) => q)).not.toContain("ROLLBACK");
  });
});
