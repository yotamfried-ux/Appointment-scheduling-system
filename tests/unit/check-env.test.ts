import { describe, expect, it } from "vitest";
import { checkEnv } from "../../scripts/check-env.mjs";

type R = { ok: boolean; errors: { name: string; why: string }[]; warnings: { name: string; why: string }[] };
const good = {
  CLOUD_SQL_DATABASE_URL: "postgresql://user:pass@10.0.0.5:5432/tori_db",
  BOOKING_TOKEN_SECRET: "k9Jd83hF0aQw2LmZx7Ct5VbN1sRyU4eT",
  CRON_SECRET: "Xr8Tq2LpW5nB7cHv",
  RESEND_API_KEY: "re_9fKx2LmPq",
  EMAIL_FROM: "Tori <noreply@mail.tori-app.co.il>",
  RESEND_WEBHOOK_SECRET: "whsec_Zm9vYmFyYmF6",
  NOTIFICATIONS_PEPPER: "Hq7Vn3Zb9Kd2Wm5R",
  APP_URL: "https://tori-app.co.il",
  NEXT_PUBLIC_SITE_URL: "https://tori-app.co.il",
  BILLING_PROVIDER: "manual",
  PAYMENTS_ENCRYPTION_KEY: "3q2+7wABAgMEBQYHCAkKCwwNDg8QERITFBUWFxgZGhs=",
  WHATSAPP_PHONE_NUMBER_ID: "1055",
  WHATSAPP_ACCESS_TOKEN: "EAAb91",
  WHATSAPP_TEMPLATE_PAYMENT: "payment_request",
  NEXT_PUBLIC_LEGAL_CONTACT: "legal@tori-app.co.il",
  NEXT_PUBLIC_A11Y_CONTACT: "a11y@tori-app.co.il",
} as Record<string, string>;
const run = (over: Record<string, string | undefined> = {}) => checkEnv({ ...good, ...over }) as R;
const names = (r: R) => r.errors.map((e) => e.name);

describe("production environment gate (OPS-08)", () => {
  it("a complete production environment passes with no errors and no warnings", () => {
    const r = run({ BILLING_PROVIDER: "stripe" });
    expect(r.errors).toEqual([]);
    expect(r.warnings).toEqual([]);
    expect(r.ok).toBe(true);
  });
  it("the manual billing provider passes but is called out", () => {
    const r = run();
    expect(r.ok).toBe(true);
    expect(r.warnings.map((w) => w.name)).toContain("BILLING_PROVIDER");
  });
  it("every required variable, when missing, is an error naming that variable", () => {
    for (const n of ["CLOUD_SQL_DATABASE_URL", "BOOKING_TOKEN_SECRET", "CRON_SECRET", "RESEND_API_KEY", "EMAIL_FROM", "RESEND_WEBHOOK_SECRET", "NOTIFICATIONS_PEPPER", "PAYMENTS_ENCRYPTION_KEY", "APP_URL", "NEXT_PUBLIC_SITE_URL"]) {
      expect(names(run({ [n]: undefined })), n).toContain(n);
      expect(names(run({ [n]: "  " })), `${n} blank`).toContain(n);
    }
  });
  it("payments: a real encryption key, SUMIT keys when SUMIT collects, no sandbox, WhatsApp complete or absent", () => {
    expect(names(run({ PAYMENTS_ENCRYPTION_KEY: "c2hvcnQ=" }))).toContain("PAYMENTS_ENCRYPTION_KEY");
    expect(names(run({ PAYMENTS_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64") }))).toContain("PAYMENTS_ENCRYPTION_KEY");
    expect(names(run({ BILLING_PROVIDER: "sumit" }))).toEqual(expect.arrayContaining(["SUMIT_COMPANY_ID", "SUMIT_API_KEY"]));
    expect(run({ BILLING_PROVIDER: "sumit", SUMIT_COMPANY_ID: "123456", SUMIT_API_KEY: "aB3dE5fG7hJ9" }).errors).toEqual([]);
    expect(names(run({ GROW_SANDBOX: "1" }))).toContain("GROW_SANDBOX");
    expect(names(run({ WHATSAPP_ACCESS_TOKEN: undefined }))).toContain("WHATSAPP_*");
    const none = run({ WHATSAPP_PHONE_NUMBER_ID: undefined, WHATSAPP_ACCESS_TOKEN: undefined, WHATSAPP_TEMPLATE_PAYMENT: undefined });
    expect(none.errors).toEqual([]);
    expect(none.warnings.map((w) => w.name)).toContain("WHATSAPP_*");
  });
  it("placeholder and test-looking secrets are refused", () => {
    expect(names(run({ BOOKING_TOKEN_SECRET: "e2e-booking-token-secret-0123456789abcdef" }))).toContain("BOOKING_TOKEN_SECRET");
    expect(names(run({ CRON_SECRET: "e2e-cron-secret-0123456789abcdef" }))).toContain("CRON_SECRET");
    expect(names(run({ NOTIFICATIONS_PEPPER: "dev-only-pepper-dev-only" }))).toContain("NOTIFICATIONS_PEPPER");
    expect(names(run({ BOOKING_TOKEN_SECRET: "short" }))).toContain("BOOKING_TOKEN_SECRET");
  });
  it("local or insecure URLs are refused", () => {
    for (const bad of ["http://127.0.0.1:54321", "http://localhost:3000", "https://localhost", "http://tori-app.co.il"]) {
      expect(names(run({ APP_URL: bad })), bad).toContain("APP_URL");
    }
    expect(names(run({ CLOUD_SQL_DATABASE_URL: "postgresql://postgres:pw@localhost:5432/tori_db" }))).toContain("CLOUD_SQL_DATABASE_URL");
  });
  it("fake providers, test switches and a disabled terms gate are refused", () => {
    expect(names(run({ EMAIL_PROVIDER: "fake" }))).toContain("EMAIL_PROVIDER");
    expect(names(run({ BILLING_PROVIDER: "fake" }))).toContain("BILLING_PROVIDER");
    for (const n of ["ALLOW_TEST_LIMIT_HEADER", "ALLOW_TEST_CLOCK", "ALLOW_TEST_LEGAL_GATE", "ALLOW_NON_PRODUCTION_DEFAULTS"]) expect(names(run({ [n]: "1" })), n).toContain(n);
    expect(names(run({ LEGAL_GATE: "off" }))).toContain("LEGAL_GATE");
    expect(names(run({ OUTBOX_KICK: "0" }))).toContain("OUTBOX_KICK");
  });
  it("missing legal contacts are warnings (a content task), not errors", () => {
    const r = run({ NEXT_PUBLIC_LEGAL_CONTACT: undefined, NEXT_PUBLIC_A11Y_CONTACT: undefined });
    expect(r.ok).toBe(true);
    expect(r.warnings.map((w) => w.name)).toEqual(expect.arrayContaining(["NEXT_PUBLIC_LEGAL_CONTACT", "NEXT_PUBLIC_A11Y_CONTACT"]));
  });
  it("never echoes a secret value in its findings", () => {
    const r = run({ BOOKING_TOKEN_SECRET: "e2e-VERYSECRETVALUE-0123456789abcdef", RESEND_API_KEY: "oops-NOTAKEY-VALUE" });
    const text = JSON.stringify(r);
    expect(text).not.toContain("VERYSECRETVALUE");
    expect(text).not.toContain("NOTAKEY");
  });
});
