import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Integration tests against a real PostgreSQL built by scripts/db/local-postgres.sh (forced RLS, unprivileged roles).
// Needs TEST_DATABASE_ADMIN_URL (loopback only); `npm run test:db` fails, never skips, without it.
export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./", import.meta.url)),
      "server-only": fileURLToPath(new URL("./tests/db/server-only.ts", import.meta.url)),
    },
  },
  test: { environment: "node", include: ["tests/db/**/*.test.ts"], globalSetup: ["tests/db/global-setup.ts"], fileParallelism: false, testTimeout: 20_000, hookTimeout: 60_000 },
});
