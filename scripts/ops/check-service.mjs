#!/usr/bin/env node
// Before a release: does the Cloud Run service have every setting the code needs, and none that must not exist in production?
// Reads names only (gcloud run services describe --format=json); it never prints a value.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const FORBIDDEN = /^(ALLOW_TEST_|ALLOW_NON_PRODUCTION_DEFAULTS$|SUPABASE_|NEXT_PUBLIC_SUPABASE_|VERCEL)/;

/** @param {any} service @param {{ required_env_vars: string[] }} manifest */
export function checkService(service, manifest) {
  const names = new Set((service?.spec?.template?.spec?.containers?.[0]?.env ?? []).map((/** @type {{ name: string }} */ e) => e.name));
  // NEXT_PUBLIC_* are compiled into the image, not read from the service
  const missing = manifest.required_env_vars.filter((n) => !n.startsWith("NEXT_PUBLIC_") && !names.has(n));
  return { missing, forbidden: [...names].filter((n) => FORBIDDEN.test(n)) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [service, manifest] = process.argv.slice(2, 4).map((p) => JSON.parse(readFileSync(p, "utf8")));
  const { missing, forbidden } = checkService(service, manifest);
  if (missing.length) console.error(`::error::The Cloud Run service is missing: ${missing.join(", ")} (docs/runbooks/release-and-rollback.md)`);
  const tests = forbidden.filter((n) => n.startsWith("ALLOW_"));
  const retired = forbidden.filter((n) => !n.startsWith("ALLOW_"));
  if (tests.length) console.error(`::error::Test switches are set on the live service: ${tests.join(", ")}`);
  if (retired.length) console.warn(`::warning::Settings of retired providers are still on the service, remove them: ${retired.join(", ")}`);
  process.exit(missing.length || tests.length ? 1 : 0);
}
