import { execFileSync } from "node:child_process";
import { ADMIN_URL } from "./helpers/stack";

export default function setup() {
  if (process.env.KEEP_DB === "1") return; // reuse the database of the previous run
  execFileSync("scripts/db/local-postgres.sh", [ADMIN_URL, "tori_test_e2e"], { stdio: "inherit" });
}
