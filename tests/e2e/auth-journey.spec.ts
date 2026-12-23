import { expect, test } from "@playwright/test";
import { createUser, newAccount, signIn } from "./helpers/identity";

// Persona "דנה" (salon owner): what THIS application does around sign-in (ACC-01, ACC-02, ACC-04, SEC-07).
// Passwords, verification mails and codes live between the browser and Firebase, which does not exist here: those parts are NOT TESTED by this file (docs/09-gaps.md).
const unique = () => `dana+${Date.now()}${Math.floor(Math.random() * 1e4)}@example.com`;

test("ACC-04: without a session every private page leads to sign-in, and the API answers 401", async ({ page, request }) => {
  for (const path of ["/dashboard", "/customers", "/reports", "/settings/services", "/onboarding"]) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/auth\/login/);
  }
  expect((await request.get("/api/owner/appointments?date=2026-01-01")).status()).toBe(401);
});

test("ACC-01: a new account without a business lands on onboarding", async ({ page }) => {
  const email = unique();
  await newAccount(page.context(), email);
  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/onboarding/);
  await expect(page.getByTestId("whoami")).toHaveText(email);
});

test("signing out ends the session in this browser", async ({ page, context }) => {
  await newAccount(context, unique());
  await page.goto("/onboarding");
  await page.getByRole("button", { name: "יציאה" }).click();
  await expect(page).toHaveURL(/\/$/);
  expect((await context.cookies()).filter((c) => c.name === "tori_session")).toEqual([]);
  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/auth\/login/);
});

test("the session cookie is invisible to page scripts (docs/05 §5.2)", async ({ page, context }) => {
  await newAccount(context, unique());
  await page.goto("/onboarding");
  expect(await page.evaluate(() => document.cookie)).not.toContain("tori_session");
});

test("sign-up form: short password and mismatch are explained next to the field", async ({ page }) => {
  await page.goto("/auth/sign-up");
  await page.getByLabel("אימייל").fill(unique());
  await page.getByLabel("סיסמה", { exact: true }).fill("sh1");
  await page.getByLabel("אימות סיסמה").fill("different");
  await page.getByRole("button", { name: "יצירת חשבון" }).click();
  await expect(page.getByText("הסיסמה חייבת להכיל לפחות 6 תווים.")).toBeVisible();
  await expect(page.getByText("הסיסמאות אינן זהות.")).toBeVisible();
  await expect(page.getByLabel("סיסמה", { exact: true })).toHaveAttribute("aria-invalid", "true");
  await expect(page).toHaveURL(/\/auth\/sign-up$/);
});

test("an invalid or expired link lands on a safe error page (no reflected text, no outside address)", async ({ page }) => {
  await page.goto("/auth/confirm?mode=bogus&next=//evil.example");
  await expect(page).toHaveURL(/\/auth\/error\?reason=expired/);
  await expect(page.getByText("הקישור פג תוקף")).toBeVisible();
  await page.goto("/auth/error?reason=<script>alert(1)</script>");
  await expect(page.getByText("אירעה שגיאה לא צפויה.")).toBeVisible();
  expect(await page.content()).not.toContain("<script>alert(1)</script>");
});

test("second factor: the password alone (aal1) does not reach the app; with the code (aal2) it does", async ({ page, context }) => {
  const email = unique();
  await createUser(email, { factor: true });
  await signIn(context, email);
  for (const path of ["/dashboard", "/onboarding", "/settings/security"]) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/auth\/mfa/);
  }
  await signIn(context, email, { secondFactor: true });
  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/onboarding/);
});

test("an account without a second factor is never sent to the code page", async ({ page, context }) => {
  await newAccount(context, unique());
  await page.goto("/auth/mfa");
  await expect(page).not.toHaveURL(/\/auth\/mfa/);
});
