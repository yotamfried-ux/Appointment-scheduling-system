import { expect, test } from "@playwright/test";
import { fits, shop, sql } from "./world";

test("spec 8.1: the tour opens by itself after registration, can be skipped, and stays behind the question mark", async ({ page, context }) => {
  await shop(context, { ageDays: 0 });
  await page.goto("/dashboard");
  await expect(page.getByTestId("tutorial")).toBeVisible();
  await expect(page.getByTestId("tutorial-skip")).toBeInViewport();
  await page.getByRole("button", { name: "מעבר אל: היומן" }).click();
  await fits(page, "tutorial");
  await page.screenshot({ path: `test-results/browser/tutorial-${page.viewportSize()!.width}.png` });
  await page.getByTestId("tutorial-skip").click();
  await page.reload();
  await page.getByTestId("agenda").waitFor();
  await expect(page.getByTestId("tutorial")).toHaveCount(0);
  await page.getByTestId("help").click();
  await page.getByTestId("open-tutorial").click();
  await expect(page.getByTestId("tutorial")).toBeVisible();
});

test("spec 8.1: an existing business is not interrupted", async ({ page, context }) => {
  await shop(context);
  await page.goto("/dashboard");
  await page.getByTestId("agenda").waitFor();
  await expect(page.getByTestId("tutorial")).toHaveCount(0);
});

test("SUP-01: first answer at once, never more than three, and the whole story reaches the platform owner", async ({ page, context, browser }) => {
  const s = await shop(context, { name: "מספרת רון" });
  await page.goto("/settings/payments");
  await page.getByTestId("help").click();
  await page.getByTestId("report-bug").click();
  await page.getByTestId("ticket-text").fill("המפתח של SUMIT לא מתחבר");
  await page.getByTestId("ticket-send").click();
  const ticket = page.getByTestId("ticket");
  await expect(ticket).toContainText("בדוק חיבור");
  await expect(page.getByTestId("ticket-handoff")).toBeVisible();
  await fits(page, "support chat");
  await page.screenshot({ path: `test-results/browser/support-${page.viewportSize()!.width}.png` });
  for (let i = 0; i < 2; i++) {
    await page.getByTestId("ticket-reply").fill("עדיין לא עובד");
    await page.getByTestId("ticket-reply-send").click();
    await expect(page.getByTestId("ticket-reply").or(page.getByTestId("handed-off"))).toHaveCount(1);
    await page.waitForTimeout(300);
  }
  await expect(page.getByTestId("handed-off")).toBeVisible();
  await expect(ticket).toContainText("לא הצלחתי לפתור");
  const [t] = await sql<{ auto_replies: number; context: Record<string, string> }>("select auto_replies, context from public.support_tickets where business_id=$1", [s.id]);
  expect(t.auto_replies).toBeLessThanOrEqual(3);
  expect(t.context.page).toBe("/settings/payments");
  const boss = await browser.newContext({ viewport: page.viewportSize()! });
  await shop(boss, { admin: true });
  const portal = await boss.newPage();
  await portal.goto("http://localhost:3200/admin/support");
  const card = portal.locator("details", { hasText: "מספרת רון" }).first();
  await expect(card).toContainText("המפתח של SUMIT");
  await fits(portal, "support portal");
});

test("an idea goes straight to the platform owner; a business cannot open the portal", async ({ page, context }) => {
  await shop(context);
  await page.goto("/dashboard");
  await page.getByTestId("help").click();
  await page.getByTestId("report-idea").click();
  await page.getByTestId("ticket-text").fill("תוסיפו תזכורת ביום ההולדת");
  await page.getByTestId("ticket-send").click();
  await expect(page.getByTestId("handed-off")).toBeVisible();
  expect((await page.goto("/admin/support"))!.status()).toBe(404);
});
