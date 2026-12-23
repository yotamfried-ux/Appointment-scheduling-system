import { defineConfig, devices } from "@playwright/test";

// Browser tests of the real app on a real PostgreSQL (forced RLS, tori_app / tori_service), with the sign-in server stubbed. Loopback only.
// npm run build && TEST_DATABASE_ADMIN_URL=postgres://postgres@127.0.0.1:5432/postgres npm run test:browser
const admin = process.env.TEST_DATABASE_ADMIN_URL;
if (!admin) throw new Error("TEST_DATABASE_ADMIN_URL is required (loopback PostgreSQL superuser)");
const url = (user: string) => {
  const u = new URL(admin);
  if (!["127.0.0.1", "localhost"].includes(u.hostname)) throw new Error("loopback only");
  Object.assign(u, { pathname: "/tori_test_browser", username: user, password: "local-only" });
  return u.href;
};
const PORT = 3200;
export default defineConfig({
  testDir: "tests/browser",
  fullyParallel: true,
  workers: 3,
  timeout: 45_000,
  reporter: "list",
  globalSetup: "./tests/browser/global-setup.ts",
  use: { actionTimeout: 8_000, baseURL: `http://localhost:${PORT}`, locale: "he-IL", timezoneId: "Asia/Jerusalem", ...(process.env.E2E_CHROMIUM_PATH ? { launchOptions: { executablePath: process.env.E2E_CHROMIUM_PATH } } : {}) }, // localhost: the browser accepts the Secure session cookie there
  projects: [
    { name: "phone", use: { ...devices["Pixel 5"], viewport: { width: 360, height: 740 } } },
    { name: "desktop", use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 800 } } },
  ],
  webServer: [
    { command: "node tests/browser/auth-stub.mjs", port: 9199, reuseExistingServer: true },
    {
      command: "npm run start",
      url: `http://localhost:${PORT}/api/health`,
      reuseExistingServer: !process.env.CI,
      env: {
        PORT: String(PORT),
        APP_URL: `http://localhost:${PORT}`,
        NEXT_PUBLIC_SITE_URL: `http://localhost:${PORT}`,
        ALLOW_NON_PRODUCTION_DEFAULTS: "1",
        DATABASE_URL: url("tori_app"),
        CLOUD_SQL_DATABASE_URL: url("tori_app"),
        SERVICE_DATABASE_URL: url("tori_service"),
        FIREBASE_AUTH_EMULATOR_HOST: "127.0.0.1:9199",
        FIREBASE_PROJECT_ID: "tori-local",
        FIREBASE_TENANT_ID_TORI: "tori-local",
        BOOKING_TOKEN_SECRET: "browser-tests-only-0123456789abcdef0123",
        PAYMENTS_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"),
        CRON_SECRET: "browser-tests-cron-secret",
        EMAIL_PROVIDER: "fake",
        BILLING_PROVIDER: "sumit", // placeholder keys: no test here presses a button that would reach SUMIT
        SUMIT_COMPANY_ID: "1",
        SUMIT_API_KEY: "browser-tests",
        BILLING_WEBHOOK_SECRET: "browser-tests-billing",
        LEGAL_GATE: "off",
      },
    },
  ],
});
