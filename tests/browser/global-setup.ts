import { execFileSync } from "node:child_process";

export default function setup() {
  if (process.env.KEEP_DB === "1") return; // reuse the database of the previous run
  execFileSync("scripts/db/local-postgres.sh", [process.env.TEST_DATABASE_ADMIN_URL!, "tori_test_browser"], { stdio: "inherit" });
}
