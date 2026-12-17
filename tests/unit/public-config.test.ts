import { describe, expect, it } from "vitest";
import { missingPublicConfig, missingServerConfig } from "@/platform/public-config";

describe("missingPublicConfig (readiness covers what the pages need)", () => {
  it("is empty when NEXT_PUBLIC_SITE_URL is set", () =>
    expect(missingPublicConfig({ siteUrl: "https://turim.d2ryf.com" })).toEqual([]));
  it("names NEXT_PUBLIC_SITE_URL when missing or blank, never returning a value", () => {
    expect(missingPublicConfig({})).toEqual(["NEXT_PUBLIC_SITE_URL"]);
    expect(missingPublicConfig({ siteUrl: "   " })).toEqual(["NEXT_PUBLIC_SITE_URL"]);
    expect(JSON.stringify(missingPublicConfig({ siteUrl: "https://secret-host.example" }))).not.toContain("secret-host");
  });
});

describe("missingServerConfig", () => {
  it("a booking cannot be signed without a 32+ character secret: not ready, by name only", () => {
    expect(missingServerConfig({})).toEqual(["BOOKING_TOKEN_SECRET"]);
    expect(missingServerConfig({ bookingTokenSecret: "short" })).toEqual(["BOOKING_TOKEN_SECRET"]);
    expect(missingServerConfig({ bookingTokenSecret: "x".repeat(32) })).toEqual([]);
  });
});
