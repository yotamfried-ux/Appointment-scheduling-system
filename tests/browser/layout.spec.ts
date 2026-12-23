import { expect, test, type Page } from "@playwright/test";
import { crooked } from "./layout";
import { fits, shop, shot, sql, todayAt, visit } from "./world";

// The dialogs, forms and steps that open on top of a screen: right to left, level, equal margins, nothing cut off (tests/browser/layout.ts).
const open = async (page: Page, name: string) => {
  await fits(page, name);
  const wide = await page.locator("[role=dialog]").evaluateAll((d) => d.filter((x) => x.scrollWidth > x.clientWidth + 1).length);
  expect(wide, `${name}: dialog scrolls sideways`).toBe(0);
  await shot(page, `open-${name}`);
};
const close = async (page: Page) => { await page.keyboard.press("Escape"); await expect(page.getByRole("dialog")).toHaveCount(0); };

test("calendar: new appointment, payment, help", async ({ page, context }) => {
  const s = await shop(context);
  await visit(s, "דנה כהן", todayAt("11:00"));
  await sql("insert into public.payment_connections (business_id, provider, status) values ($1,'sumit','ok')", [s.id]);
  await page.goto("/dashboard");
  await page.getByTestId("new-appointment").click(); await open(page, "new-appointment"); await close(page);
  await page.getByRole("button", { name: "תשלום", exact: true }).first().click(); await open(page, "payment"); await close(page);
  await page.getByRole("button", { name: /עזרה/ }).first().click(); await open(page, "help");
});

test("settings: service form, provider explainer, provider keys", async ({ page, context }) => {
  await shop(context);
  await page.goto("/settings/services");
  await page.getByRole("button", { name: /הוספת שירות/ }).click(); await open(page, "service");
  await page.goto("/settings/payments");
  await page.getByTestId("play-grow").click(); await open(page, "explainer"); await close(page);
  await page.getByTestId("choose-sumit").click(); await page.getByTestId("field-apiKey").or(page.locator("[data-testid^=field-]")).first().waitFor(); await open(page, "provider-keys");
});

test("customer: edit and sell a package; first-day tour", async ({ page, context }) => {
  const s = await shop(context, { ageDays: 0 });
  const v = await visit(s, "דנה כהן", todayAt("11:00"));
  await page.goto("/dashboard"); await page.getByRole("dialog").waitFor(); await open(page, "tour");
  await page.goto(`/customers/${v.customerId}`);
  await page.getByRole("button", { name: /עריכת פרטים/ }).click(); await open(page, "customer-edit"); await close(page);
  await page.getByRole("button", { name: /מכירת חבילה/ }).click(); await open(page, "package");
});

test("booking: every step up to the details", async ({ page, context }) => {
  const s = await shop(context);
  await page.goto(`/book/${s.slug}`);
  await page.getByText("טיפול פנים").first().click();
  const next = page.getByRole("button", { name: "המשך" });
  await next.click(); await open(page, "book-day");
  await page.getByText("הזמן הפנוי הראשון").click(); await next.click(); await page.getByRole("radio", { name: /\d:\d\d/ }).first().waitFor(); await open(page, "book-time");
  await page.getByRole("radio", { name: /\d:\d\d/ }).first().click({ force: true });
  if (await next.isVisible()) await next.click();
  await page.locator("input[autocomplete=name]").waitFor(); await open(page, "book-details");
});

test("the check itself notices a crooked page", async ({ page }) => {
  await page.goto("/auth/login");
  await page.waitForTimeout(500);
  expect(await crooked(page)).toEqual([]);
  await page.evaluate(() => {
    const main = document.querySelector("main")!;
    main.insertAdjacentHTML("beforeend", `<div dir="ltr">שלום</div><p style="text-align:left">שמאלה</p><p>09:00–18:00</p><div style="display:flex;gap:4px"><button style="height:40px">א</button><button style="height:50px">ב</button></div>`);
    Object.assign(main.style, { position: "absolute", left: "0", right: "40px", width: "auto", maxWidth: "none", margin: "0" });
  });
  const found = (await crooked(page)).join("\n");
  for (const why of ["laid out left to right", "aligned to the left", "drawn backwards", "controls not level", "side margins"]) expect(found).toContain(why);
});
