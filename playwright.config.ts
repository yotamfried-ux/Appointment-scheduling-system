import { defineConfig, devices } from "@playwright/test";
import { acceptedStorageState } from "./tests/e2e/helpers/terms";
import { APP_DB, AUTH_STUB_PORT, SERVICE_DB, TENANT } from "./tests/e2e/helpers/stack";
import { BILLING_WEBHOOK_SECRET, CRON_SECRET, RESEND_WEBHOOK_SECRET } from "./tests/e2e/helpers/secrets";

const PORT = Number(process.env.PORT ?? 3100);
const baseURL = process.env.E2E_BASE_URL ?? `http://localhost:${PORT}`;

const env = {
  APP_URL: baseURL,
  NEXT_PUBLIC_SITE_URL: baseURL,
  DATABASE_URL: APP_DB,
  CLOUD_SQL_DATABASE_URL: APP_DB,
  SERVICE_DATABASE_URL: SERVICE_DB,
  FIREBASE_AUTH_EMULATOR_HOST: `127.0.0.1:${AUTH_STUB_PORT}`,
  FIREBASE_PROJECT_ID: TENANT,
  FIREBASE_TENANT_ID_TORI: TENANT,
  PAYMENTS_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"),
  BOOKING_TOKEN_SECRET: process.env.BOOKING_TOKEN_SECRET ?? "e2e-booking-token-secret-0123456789abcdef",
  ALLOW_NON_PRODUCTION_DEFAULTS: "1", // the E2E server is a production build; this opts out of the production-like lockdown (check:env refuses it in production)
  ALLOW_TEST_LIMIT_HEADER: "1", // lets E2E lower rate limits per request; ignored when APP_ENV=production
  CRON_SECRET,
  RESEND_WEBHOOK_SECRET,
  ALLOW_TEST_LEGAL_GATE: "1", // lets one test switch the terms gate on for its own requests; ignored when APP_ENV=production
  BILLING_PROVIDER: "fake", // the plug-in provider used in CI; a real one is another adapter
  BILLING_WEBHOOK_SECRET,
  EMAIL_PROVIDER: "fake", // nothing leaves the machine; failures are injected through the recipient address
  OUTBOX_KICK: "0", // specs trigger the runner explicitly so attempt counts are deterministic
  ALLOW_TEST_CLOCK: "1", // lets the reminder job take ?now=; refused when APP_ENV=production
  PORT: String(PORT),
};

export default defineConfig({
  testDir: "tests/e2e",
  tsconfig: "./tests/e2e/tsconfig.json",
  globalSetup: "./tests/e2e/global-setup.ts",
  workers: 3,
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0, // a retry-pass is reported FLAKY, never silently green
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL,
    // Every browser starts as one that already accepted the current terms (the booking form shows no box); specs about the box start empty with test.use({ storageState: { cookies: [], origins: [] } }).
    storageState: acceptedStorageState(new URL(baseURL).origin), trace: "retain-on-failure", screenshot: "only-on-failure", locale: "he-IL", timezoneId: "Asia/Jerusalem",
    // optional: run against an already-installed Chromium (offline machines); CI installs the matching browser itself
    ...(process.env.E2E_CHROMIUM_PATH ? { launchOptions: { executablePath: process.env.E2E_CHROMIUM_PATH } } : {}),
  },
  projects: [
    { name: "mobile-360", testIgnore: /journeys\//, use: { ...devices["Pixel 5"], viewport: { width: 360, height: 740 } } },
    { name: "desktop", testIgnore: /journeys\//, use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 800 } } },
    // User-journey simulations: each test brings its own browsers (an owner at a desk, customers on phones), so one project is enough.
    { name: "journeys", testMatch: /journeys\/.*\.spec\.ts/, fullyParallel: false, use: { ...devices["Desktop Chrome"] } },
  ],
  webServer: process.env.E2E_BASE_URL
    ? undefined
    : [{ command: "node tests/browser/auth-stub.mjs", port: AUTH_STUB_PORT, reuseExistingServer: true }, {
        command: "npm run start -- --keepAliveTimeout 65000", // the test client reuses connections; Node closes idle ones after 5 s by default, which showed up as ECONNRESET / "socket hang up" in otherwise passing tests
        url: `${baseURL}/api/health`,
        reuseExistingServer: !process.env.CI,
        timeout: 120_000,
        env,
      }],
});
