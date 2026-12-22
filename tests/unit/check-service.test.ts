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
  it("an empty answer is not 'ready'", () => {
    expect(checkService({}, manifest).missing.length).toBeGreaterThan(5);
  });
});
