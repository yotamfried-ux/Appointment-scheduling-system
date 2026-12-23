import { expect, test } from "@playwright/test";
import { loginAs, makeBusiness } from "./helpers/business";

// Round trips to the database per owner request (the API reports them in Server-Timing outside production). A silent fallback to a slower query path once added a call to every owner request unnoticed; this count catches it.
// The live-session check goes to Firebase, not to the database, so it is not counted.
test("the owner context costs one read: /api/owner/version makes exactly four database transactions (session user, context and version reads)", async ({ page }) => {
  const c = await makeBusiness("barber");
  await loginAs(page, c.ownerEmail);
  await page.request.get("/api/owner/version"); // warm-up
  const r = await page.request.get("/api/owner/version");
  expect(r.status()).toBe(200);
  const timing = r.headers()["server-timing"] ?? "";
  expect(timing).toMatch(/db;dur=[\d.]+;desc="4 calls"/);
});
