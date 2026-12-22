import { expect, test } from "@playwright/test";
import { fits, shop, shot, sql } from "./world";

test("BIL-13: a business sees its paid plan and invoices, cancels, and takes the cancellation back", async ({ page, context }) => {
  const s = await shop(context);
  await page.goto("/settings/billing");
  await expect(page.getByRole("button", { name: "הפעלת המנוי" })).toHaveCount(2); // on trial, both plans can be bought, the current one too
  await sql("update public.subscriptions set status='active', plan_id='starter', provider='sumit', external_customer_id='1', current_period_end=now() + interval '20 days' where business_id=$1", [s.id]);
  await sql("insert into public.billing_charges (business_id, kind, plan_id, amount_cents, period_start, period_end, status, transaction_ref, document_number, document_url, paid_at) values ($1,'checkout','starter',7900,now(),now()+interval '1 month','paid',gen_random_uuid()::text,'1042','https://docs.example.com/1042',now())", [s.id]);
  await page.reload();
  await expect(page.getByTestId("billing-invoices")).toContainText("1042");
  await fits(page, "billing active");
  await shot(page, "billing-active");
  await page.getByTestId("choose-pro").click(); // one tap asks, it does not charge
  await expect(page.getByTestId("confirm-pro")).toBeVisible();
  expect(await sql("select 1 from public.billing_charges where business_id=$1 and kind='upgrade'", [s.id])).toHaveLength(0);
  await page.getByRole("button", { name: "לא עכשיו" }).click();
  await page.getByTestId("billing-cancel").click();
  await page.getByTestId("billing-cancel-yes").click();
  await expect(page.getByTestId("billing-resume")).toBeVisible();
  await fits(page, "billing cancelled");
  await page.getByTestId("billing-resume").click();
  await expect(page.getByTestId("billing-cancel")).toBeVisible();
  const [row] = await sql<{ status: string }>("select status from public.subscriptions where business_id=$1", [s.id]);
  expect(row.status).toBe("active");
});
