import { expect, test } from "@playwright/test";
import { shop, sql, todayAt, visit } from "./world";

// Regenerates the pictures of the guided tour from the running product (spec 8.1: real screens). CAPTURE=1 npm run test:browser -- capture.spec --project desktop
test.skip(!process.env.CAPTURE, "writes public/tutorial");
test.use({ viewport: { width: 1000, height: 620 } });

test("guided tour pictures", async ({ page, context }) => {
  const s = await shop(context, { name: "סטודיו נועה" });
  await sql("update public.availability_rules set start_minute=480, end_minute=1140 where business_id=$1", [s.id]);
  await visit(s, "דנה כהן", todayAt("09:00"), "completed");
  const a = await visit(s, "יעל ברק", todayAt("10:00"), "completed");
  await visit(s, "רוני אלון", todayAt("12:00"), "completed");
  await page.goto("/dashboard");
  await page.getByTestId("agenda").waitFor();
  await page.waitForTimeout(900);
  await page.getByTestId("agenda-title").evaluate((e) => window.scrollTo(0, e.getBoundingClientRect().top + scrollY - 40));
  await page.screenshot({ path: "public/tutorial/calendar.png" });
  await page.goto("/settings/payments");
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: "כן" }).first().click();
  await page.getByRole("button", { name: "כן" }).nth(1).click();
  await page.waitForTimeout(600);
  await page.getByText("שתי שאלות, והמלצה אחת").evaluate((e) => window.scrollTo(0, e.getBoundingClientRect().top + scrollY - 40));
  await page.screenshot({ path: "public/tutorial/payments.png" });
  await sql("insert into public.payment_connections (business_id, provider, status) values ($1,'sumit','ok')", [s.id]);
  await page.goto("/dashboard");
  await page.getByTestId(`pay-${a.id}`).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.waitForTimeout(500);
  await page.screenshot({ path: "public/tutorial/whatsapp.png" });
});
