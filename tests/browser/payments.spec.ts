import { expect, test } from "@playwright/test";
import { fits, shop, shot, sql, todayAt, visit } from "./world";

test("PAY-01..05: connect a provider, send a link, the customer pays, the agenda says so", async ({ page, context, browser }) => {
  const s = await shop(context);
  const a = await visit(s, "דנה כהן", todayAt("00:30"));
  await page.goto("/settings/payments");
  await fits(page, "payments hub");
  await page.getByTestId("q-wallets-yes").click();
  await page.getByTestId("q-documents-yes").click();
  await expect(page.getByTestId("provider-grow")).toHaveAttribute("data-recommended", "true");
  await shot(page, "payments-hub");
  await page.getByTestId("play-sumit").click();
  await expect(page.getByTestId("video-sumit")).toHaveAttribute("data-playing", "true");
  await fits(page, "provider video");
  await page.screenshot({ path: `test-results/browser/video-${page.viewportSize()!.width}.png` });
  await page.keyboard.press("Escape");

  await page.getByTestId("choose-fake").click();
  await page.getByTestId("field-apiKey").fill("bad");
  await page.getByTestId("test-connection").click();
  await expect(page.getByTestId("test-result")).toHaveAttribute("data-ok", "false");
  await page.getByTestId("field-apiKey").fill("good-key-123");
  await page.getByTestId("test-connection").click();
  await expect(page.getByTestId("test-result")).toHaveAttribute("data-ok", "true");
  await expect(page.getByTestId("connection-status")).toHaveAttribute("data-status", "ok");
  await fits(page, "payments hub connected");
  await shot(page, "payments-connected");
  const stored = await sql<{ ciphertext: string }>("select ciphertext from public.payment_credentials where business_id=$1", [s.id]);
  expect(stored[0].ciphertext).not.toContain("good-key-123");

  await page.goto("/dashboard");
  await page.getByTestId(`pay-${a.id}`).click();
  await page.getByTestId("pay-extra").fill("30");
  await expect(page.getByTestId("pay-total")).toHaveText("280 ₪");
  await fits(page, "payment dialog");
  await page.screenshot({ path: `test-results/browser/pay-dialog-${page.viewportSize()!.width}.png` });
  await page.getByTestId("pay-link").click();
  const href = await page.getByTestId("open-whatsapp").getAttribute("href");
  expect(href).toContain("https://wa.me/97250");
  const link = decodeURIComponent(href!).match(/\/pay\/[0-9a-f]{64}/)![0];

  const phone = await (await browser.newContext({ viewport: { width: 360, height: 740 } })).newPage();
  await phone.goto(`http://localhost:3200${link}`);
  await expect(phone.getByTestId("pay-amount")).toHaveText("280 ₪");
  await fits(phone, "customer pay page");
  await phone.screenshot({ path: "test-results/browser/pay-page-360.png" });
  await phone.goto(`http://localhost:3200${link}/done?success=1`); // a made-up "I paid" address
  await expect(phone.getByTestId("pay-checking")).toBeVisible();
  expect((await sql<{ status: string }>("select status from public.appointment_payments where appointment_id=$1", [a.id]))[0].status).toBe("pending");
  await phone.goto(`http://localhost:3200${link}`);
  await phone.getByTestId("pay-open").click();
  await phone.getByTestId("fake-pay").click();
  await expect(phone.getByTestId("pay-done")).toBeVisible({ timeout: 20_000 });
  await fits(phone, "customer paid page");

  await page.goto("/dashboard");
  await expect(page.getByTestId(`pay-chip-${a.id}`).first()).toHaveText("שולם");
});

test("PAY-06: an online booking is held until its deposit is paid", async ({ page, context }) => {
  const s = await shop(context);
  await page.goto("/settings/payments");
  await page.getByTestId("choose-fake").click();
  await page.getByTestId("field-apiKey").fill("good-key-123");
  await page.getByTestId("test-connection").click();
  await expect(page.getByTestId("connection-status")).toHaveAttribute("data-status", "ok");
  await page.getByTestId("toggle-deposit").click();
  await expect(page.getByTestId("toggle-deposit")).toBeEnabled();
  await page.goto(`/book/${s.slug}`);
  await page.locator('input[name="service"]').first().check({ force: true });
  await page.getByTestId("continue").click();
  await page.getByRole("button", { name: /הזמן הפנוי הראשון/ }).click();
  await page.getByTestId("continue").click();
  await page.locator('input[name="time"]').first().check({ force: true });
  await page.getByTestId("continue").click();
  await page.getByLabel("שם מלא").fill("נועם לוי");
  await page.getByLabel("טלפון נייד").fill("050-1234567");
  await page.getByLabel("אימייל").fill("noam@example.com");
  await page.getByRole("checkbox").first().check();
  await page.getByTestId("continue").click();
  await expect(page.getByTestId("deposit-call")).toBeVisible();
  await fits(page, "booking done with deposit");
  await shot(page, "booking-deposit");
  const status = async () => (await sql<{ status: string }>("select status from public.appointments where business_id=$1", [s.id]))[0].status;
  expect(await status()).toBe("pending");
  await page.getByTestId("deposit-pay").click();
  await page.getByTestId("pay-open").click();
  await page.getByTestId("fake-pay").click();
  await expect(page.getByTestId("pay-done")).toContainText("שוריין", { timeout: 20_000 });
  expect(await status()).toBe("confirmed");
});

test("PAY-07: a package is sold and punched", async ({ page, context }) => {
  const s = await shop(context);
  const a = await visit(s, "רוני לוי", todayAt("00:30"));
  await page.goto(`/customers/${a.customerId}`);
  await page.getByTestId("package-new").click();
  await page.getByTestId("package-name").fill("10 טיפולי פנים");
  await page.getByTestId("package-price").fill("2000");
  await fits(page, "customer page");
  await page.getByTestId("package-cash").click();
  await expect(page.getByTestId("payment-recorded")).toBeVisible();
  await page.goto("/dashboard");
  await page.getByTestId(`pay-${a.id}`).click();
  await page.locator('[data-testid^="punch-"]').click();
  await expect(page.getByTestId(`pay-chip-${a.id}`).first()).toHaveText("שולם");
  expect((await sql<{ used: number }>("select used from public.customer_packages where business_id=$1", [s.id]))[0].used).toBe(1);
});

test("PAY-09: no payment figures without a provider; with one, what came in and which visits have no recorded payment; the visit opens in the calendar and is settled there", async ({ page, context }) => {
  const s = await shop(context);
  const ago = (h: number) => new Date(Date.now() - h * 3_600_000);
  const paid = await visit(s, "דנה כהן", ago(6), "completed");
  await page.goto("/reports");
  await expect(page.getByTestId("kpis")).toBeVisible(); // figures from finished visits are always there
  await expect(page.getByTestId("payment-summary")).toHaveCount(0);
  await sql("insert into public.appointment_payments (business_id, appointment_id, kind, method, amount_cents, description, status, paid_at) values ($1,$2,'deposit','cash',100,'טיפול פנים','paid',now())", [s.id, paid.id]);
  await page.reload();
  await expect(page.getByTestId("kpis")).toBeVisible();
  await expect(page.getByTestId("payment-summary")).toHaveCount(0); // a payment marked by hand does not bring them back
  await sql("delete from public.appointment_payments where business_id=$1", [s.id]);
  await sql("insert into public.payment_connections (business_id, provider, status) values ($1,'sumit','ok')", [s.id]);
  await page.reload();
  await expect(page.getByTestId("payments-untracked")).toBeVisible();
  await fits(page, "reports, no payment yet");
  await sql("insert into public.appointment_payments (business_id, appointment_id, kind, method, amount_cents, description, status, paid_at, created_at) values ($1,$2,'balance','cash',25000,'טיפול פנים','paid',now(), now() - interval '3 days')", [s.id, paid.id]);
  const open = await visit(s, "אלכסנדרה בן־שושן קליינמן", ago(4), "completed");
  await page.reload();
  await expect(page.getByTestId("received")).toHaveText(/250\s\u200f?₪/);
  await expect(page.getByTestId("unpaid")).toHaveText(/250\s\u200f?₪/);
  await page.getByTestId("unpaid-details").locator("summary").click();
  await expect(page.getByTestId("unpaid-customer")).toHaveCount(1);
  await expect(page.getByTestId("unpaid-customer")).toContainText("אלכסנדרה");
  await fits(page, "reports, unpaid list");
  await shot(page, "reports-unpaid");
  await page.getByTestId("unpaid-customer").getByRole("link", { name: /פתיחה ביומן/ }).click();
  await page.getByTestId(`pay-${open.id}`).click();
  await page.getByRole("button", { name: "מזומן" }).click();
  await expect.poll(async () => (await sql<{ status: string }>("select status from public.appointment_payments where appointment_id=$1", [open.id]))[0]?.status).toBe("paid");
  await page.goto("/reports");
  await expect(page.getByTestId("received")).toHaveText(/500\s\u200f?₪/);
  await expect(page.getByTestId("unpaid")).toHaveText(/^\u200f?0\s\u200f?₪/);
  await expect(page.getByTestId("unpaid-details")).toHaveCount(0);
});
