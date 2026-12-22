import { expect, test } from "@playwright/test";
import { fits, shop, shot, todayAt, visit } from "./world";

// Every screen a business or its customer uses, with real data: nothing cut off, nothing that needs sideways scrolling, WCAG AA (axe), on a 360 px phone and on a laptop.
const PUBLIC = ["/", "/auth/login", "/auth/sign-up", "/auth/forgot-password", "/terms", "/privacy", "/accessibility", "/cookies"];
for (const path of PUBLIC)
  test(`public ${path}`, async ({ page }) => {
    await page.goto(path);
    await fits(page, path);
    await shot(page, `page${path.replace(/\W/g, "-")}`);
  });

const OWNER = ["/dashboard", "/customers", "/reports", "/settings/services", "/settings/hours", "/settings/team", "/settings/booking", "/settings/payments", "/settings/billing", "/settings/security", "/settings/account"];
for (const path of OWNER)
  test(`owner ${path}`, async ({ page, context }) => {
    const s = await shop(context, { name: "הסטודיו של נועה לקוסמטיקה וטיפוח" });
    await visit(s, "אלכסנדרה בן־שושן קליינמן", todayAt("10:00"));
    await visit(s, "דנה כהן", todayAt("11:00"), "pending");
    await visit(s, "יוסי לוי", todayAt("14:00"), "completed");
    const res = await page.goto(path);
    expect(res!.status()).toBe(200);
    await page.waitForLoadState("networkidle");
    await fits(page, path);
    await shot(page, `page${path.replace(/\W/g, "-")}`);
  });

test("platform admin: every tab and the inbox", async ({ page, context }) => {
  test.setTimeout(90_000);
  const s = await shop(context, { admin: true, name: "הסטודיו של נועה לקוסמטיקה וטיפוח" });
  await visit(s, "דנה כהן", todayAt("11:00"));
  await page.goto("/admin");
  const tabs = page.getByRole("navigation", { name: "אזורי לוח המנהל" }).getByRole("button");
  for (let i = 0; i < await tabs.count(); i++) {
    await tabs.nth(i).click();
    await fits(page, `admin tab ${i}`);
    await shot(page, `page-admin-${i}`);
    if (i === 2) {
      // every value stands under its own heading
      const cells = page.locator("main tbody tr").first().locator("td");
      expect(await cells.count()).toBe(await page.locator("main thead th").count());
      expect(await cells.evaluateAll((c) => c.map((x) => x.getAttribute("data-label")))).toEqual(await page.locator("main thead th").allTextContents());
    }
  }
  await page.goto("/admin/support");
  await fits(page, "/admin/support");
});

test("owner calendar: week and month", async ({ page, context }) => {
  const s = await shop(context);
  await visit(s, "דנה כהן", todayAt("11:00"));
  await page.goto("/dashboard");
  await page.getByTestId("agenda").waitFor();
  for (const [name, label] of [["week", /^(ב?שבוע|שבועי)/], ["month", /^(ב?חודש|חודשי)/]] as const) {
    await page.getByRole("tab", { name: label }).or(page.getByRole("button", { name: label })).or(page.getByRole("radio", { name: label })).first().click();
    await page.waitForTimeout(500);
    await fits(page, name);
    await shot(page, `page-${name}`);
  }
});

test("customer card and the public booking page", async ({ page, context }) => {
  const s = await shop(context);
  const v = await visit(s, "דנה כהן", todayAt("11:00"));
  for (const path of [`/customers/${v.customerId}`, `/book/${s.slug}`]) {
    await page.goto(path);
    await page.waitForLoadState("networkidle");
    await fits(page, path);
    await shot(page, `page-${path.split("/")[1]}-one`);
  }
});

test("landing: dark theme is readable; with reduced motion nothing moves, without it something does", async ({ browser }) => {
  const size = test.info().project.use.viewport!;
  const moving = async (reducedMotion: "reduce" | "no-preference") => {
    const ctx = await browser.newContext({ viewport: size, reducedMotion, colorScheme: "dark" });
    const page = await ctx.newPage();
    await page.goto("http://localhost:3200/");
    await page.waitForTimeout(300);
    const n = await page.evaluate(() => document.getAnimations().filter((a) => a.playState === "running" && Number(a.effect?.getComputedTiming().activeDuration) > 100).length);
    if (reducedMotion === "reduce") {
      await fits(page, "landing dark");
      await shot(page, "page-dark");
    }
    await ctx.close();
    return n;
  };
  expect(await moving("reduce")).toBe(0);
  expect(await moving("no-preference")).toBeGreaterThan(0);
});

test("landing scenes: each plays once when reached, every sign ends up drawn, nothing loops; without motion nothing waits", async ({ browser }) => {
  const size = test.info().project.use.viewport!;
  for (const reducedMotion of ["no-preference", "reduce"] as const) {
    const ctx = await browser.newContext({ viewport: size, reducedMotion });
    const page = await ctx.newPage();
    await page.goto("http://localhost:3200/");
    await page.waitForTimeout(600);
    const waiting = () => page.locator('[data-scene="wait"]').count();
    const before = await waiting();
    if (reducedMotion === "reduce") expect(before).toBe(0);
    else expect(before).toBeGreaterThan(5);
    expect(await page.evaluate(() => document.getAnimations().filter((a) => a.effect?.getComputedTiming().iterations === Infinity).length), "endless motion").toBe(0);
    for (let y = 0; y < await page.evaluate(() => document.body.scrollHeight); y += size.height * 0.6) {
      await page.evaluate((top) => window.scrollTo({ top, behavior: "instant" }), y);
      await page.waitForTimeout(80);
    }
    await page.waitForTimeout(3500);
    expect(await waiting()).toBe(0);
    const unfinished = await page.evaluate(() => [...document.querySelectorAll("[data-scene] :is(.s-rise, .s-side, .s-pop, .s-line, .s-drop)")].filter((e) => !["none", "matrix(1, 0, 0, 1, 0, 0)"].includes(getComputedStyle(e).transform)).length);
    expect(unfinished).toBe(0);
    await ctx.close();
  }
});
