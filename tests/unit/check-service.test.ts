import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import manifest from "@/docs/infrastructure/manifest.json";
import { checkService } from "@/scripts/ops/check-service.mjs";

const service = (names: string[]) => ({ spec: { template: { spec: { containers: [{ env: names.map((name) => ({ name, value: "not-for-printing" })) }] } } } });

describe("the live service before a release", () => {
  const all = manifest.required_env_vars;
  it("complete: nothing to say", () => {
    expect(checkService(service(all), manifest)).toEqual({ missing: [], forbidden: [] });
  });
  it("names what is missing, and never a value", () => {
    const r = checkService(service(all.filter((n) => n !== "PAYMENTS_ENCRYPTION_KEY")), manifest);
    expect(r.missing).toEqual(["PAYMENTS_ENCRYPTION_KEY"]);
    expect(JSON.stringify(r)).not.toContain("not-for-printing");
  });
  it("finds test switches and leftovers of retired providers", () => {
    expect(checkService(service([...all, "ALLOW_TEST_CLOCK", "SUPABASE_SECRET_KEY"]), manifest).forbidden).toEqual(["ALLOW_TEST_CLOCK", "SUPABASE_SECRET_KEY"]);
  });
  it("the database address may have either of the two names the code reads, but one must be there", () => {
    const without = all.filter((n) => n !== "CLOUD_SQL_DATABASE_URL");
    expect(checkService(service([...without, "DATABASE_URL"]), manifest).missing).toEqual([]);
    expect(checkService(service(without), manifest).missing).toEqual(["CLOUD_SQL_DATABASE_URL"]);
  });
  it("stops on a test switch, except the one the release itself removes", () => {
    const run = (names: string[]) => {
      const file = join(mkdtempSync(join(tmpdir(), "svc-")), "service.json");
      writeFileSync(file, JSON.stringify(service(names)));
      return spawnSync("node", ["scripts/ops/check-service.mjs", file, "docs/infrastructure/manifest.json"], { encoding: "utf8" });
    };
    expect(run([...all, "ALLOW_TEST_CLOCK"]).status).toBe(1);
    const allowed = run([...all, "ALLOW_NON_PRODUCTION_DEFAULTS"]);
    expect(allowed.status).toBe(0);
    expect(allowed.stderr).toContain("this release removes it");
    expect(readFileSync(".github/workflows/deploy.yml", "utf8")).toContain("--remove-env-vars=ALLOW_NON_PRODUCTION_DEFAULTS");
  });
  it("an empty answer is not 'ready'", () => {
    expect(checkService({}, manifest).missing.length).toBeGreaterThan(5);
  });
});
