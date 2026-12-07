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
                bindings: { ...TEST_SECRETS, TEST_MIGRATIONS: migrations, VENMO_HANDLE: "GalaBar" },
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
          // Browser code, executed against a simulated DOM.
          test: {
            name: "client",
            environment: "happy-dom",
            include: ["test/client/**/*.test.ts"],
          },
        },
      ],
      coverage: {
        provider: "istanbul" as const,
        include: ["src/**/*.ts"],
        // Entry files only wire real browser globals (window, document) into
        // already-tested classes; they're exercised by the Playwright suite.
        exclude: ["src/client/entry-*.ts", "src/worker/env.ts"],
        reporter: ["text", "html", "json-summary"],
        thresholds: { lines: 100, functions: 100, branches: 100, statements: 100 },
      },
    },
  };
});
