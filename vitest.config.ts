import { fileURLToPath } from "node:url";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export const TEST_SECRETS = {
  EVENT_PIN: "2468",
  ADMIN_PIN: "135790",
  SESSION_SECRET: "test-session-secret",
};

export default defineConfig(async () => {
  const migrations = await readD1Migrations("./migrations");
  return {
    test: {
      projects: [
        {
          // API + shared logic, executed inside the real Workers runtime (workerd)
          // with a local D1 database and rate-limit bindings from wrangler.jsonc.
          plugins: [
            cloudflareTest({
              wrangler: { configPath: "./wrangler.jsonc" },
              miniflare: {
                bindings: { ...TEST_SECRETS, TEST_MIGRATIONS: migrations, VENMO_HANDLE: "HolidayBar" },
              },
            }),
          ],
          test: {
            name: "worker",
            include: ["test/worker/**/*.test.ts", "test/shared/**/*.test.ts"],
            setupFiles: ["./test/worker/setup.ts"],
          },
        },
        {
          // Browser code (React), executed against a simulated DOM.
          resolve: { alias: { "@": fileURLToPath(new URL("./src/client", import.meta.url)) } },
          oxc: { jsx: { runtime: "automatic" as const } },
          test: {
            name: "client",
            environment: "happy-dom",
            include: ["test/client/**/*.test.{ts,tsx}"],
            setupFiles: ["./test/client/setup.ts"],
          },
        },
      ],
      coverage: {
        provider: "istanbul" as const,
        include: ["src/**/*.{ts,tsx}"],
        // Entry files only wire real browser globals (window, document) into
        // already-tested components; they're exercised by the Playwright suite.
        exclude: ["src/client/entry-*.tsx", "src/worker/env.ts"],
        reporter: ["text", "html", "json-summary"],
        thresholds: { lines: 100, functions: 100, branches: 100, statements: 100 },
      },
    },
  };
});
