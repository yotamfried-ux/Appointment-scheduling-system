import { execFileSync } from "node:child_process";

export default function setup() {
  const admin = process.env.TEST_DATABASE_ADMIN_URL;
  if (!admin) throw new Error("TEST_DATABASE_ADMIN_URL is required (loopback PostgreSQL superuser, e.g. postgres://postgres@127.0.0.1:5432/postgres)");
  execFileSync("scripts/db/local-postgres.sh", [admin, "tori_test"], { stdio: "inherit" });
}
