// The stack the browser tests run on: a loopback PostgreSQL built by scripts/db/local-postgres.sh and the Firebase stand-in. No cloud, no secrets.
const admin = new URL(process.env.TEST_DATABASE_ADMIN_URL ?? "postgres://postgres@127.0.0.1:5432/postgres");
if (!["127.0.0.1", "localhost"].includes(admin.hostname)) throw new Error("TEST_DATABASE_ADMIN_URL must be a loopback PostgreSQL");
const db = (user?: string) => {
  const u = new URL(admin);
  u.pathname = "/tori_test_e2e";
  if (user) Object.assign(u, { username: user, password: "local-only" });
  return u.href;
};
export const ADMIN_URL = admin.href;
export const ADMIN_DB = db();
export const APP_DB = db("tori_app");
export const SERVICE_DB = db("tori_service");
export const TENANT = "tori-local";
export const AUTH_STUB_PORT = 9199;
