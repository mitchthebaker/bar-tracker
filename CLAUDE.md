# CLAUDE.md

Guidance for Claude (and humans) working in this repository. Read `docs/ARCHITECTURE.md` before making structural changes.

## What this is
This is a phone-first bar tally and inventory tracker for an ice skating gala. Cashiers tap items, see the total to charge on Venmo, and record the sale. Organizers manage stock and export a reconciliation spreadsheet. **It never processes payments.**

Stack: Cloudflare Workers (static assets + Hono API), D1 (SQLite), vanilla TypeScript frontend bundled by esbuild, Vitest, and Playwright.

## Commands
```bash
pnpm install                # pnpm only; see ADR-018
cp .dev.vars.example .dev.vars
pnpm run db:migrate:local && pnpm run db:seed:local
pnpm run dev                 # http://localhost:8787 (cashier) and /admin
pnpm run typecheck           # three tsconfigs: worker, client (DOM), node (e2e/tooling)
pnpm test                   # Vitest, both projects
pnpm run test:coverage       # must stay at 100% (enforced thresholds)
pnpm run test:e2e            # Playwright against a throwaway local Worker + D1
pnpm run check               # all of the above; run before every commit
```

## Ground rules (guardrails)
- **Keep 100% unit coverage.** Every change to `src/` ships with tests. Don't lower the thresholds or add coverage exclusions without the user's approval. Worker/shared tests go in `test/worker` or `test/shared`. UI tests go in `test/client`.
- **Add or adjust an e2e spec** for any change to a user-facing flow (sign-in, ringing up, voiding, admin edits, exports).
- **Money is integer cents** everywhere. Never use floats for money. Convert only for display (`formatCents`) or spreadsheet cells (`centsToDollars`).
- **The server owns prices and totals.** Never accept a price or total from the client.
- **Never mutate or delete sales.** Voiding (setting `voided_at`) is the only allowed change. Stock and revenue are calculated from non-voided `sale_lines`. Don't add stored counters.
- **Keep sale recording idempotent.** The client-supplied UUID is the idempotency key, and the client reuses it on retry.
- **Schema changes need a new migration file** (`migrations/000N_description.sql`). Never edit an applied migration.
- **Never build UI with `innerHTML`.** Use `h()` from `src/client/dom.ts`. No inline scripts or styles, because the CSP in `public/_headers` blocks them.
- **Validate every request body with zod** in `src/worker/schemas.ts`. Partial-update schemas must not have `.default()` values (a PATCH would reset fields; this bug has happened before).
- **No new secrets in code or `wrangler.jsonc`.** PINs and `SESSION_SECRET` are Worker secrets (`.dev.vars` locally; that file is gitignored).
- **Keep the cashier UI fast to use:** tap targets at least 44 px, the total always visible, and no confirmation step on the normal sale path.
- **Use pnpm only.** Don't add `package-lock.json`, `yarn.lock` or `.npmrc` tweaks. Use `pnpm add` / `pnpm add -D`, commit `pnpm-lock.yaml`, and add any dependency whose install script must run to `pnpm.onlyBuiltDependencies` in `package.json`. Don't add a `pnpm-workspace.yaml` without a `packages` list, because pnpm 9 refuses to install with one (see ADR-019). Keep `@playwright/test` pinned to an exact version so it matches the installed browsers.
- **Keep dependencies minimal.** Ask before adding a runtime dependency. The Worker bundle must stay Workers-compatible (no Node fs/net).
- **Record decisions.** For an architectural decision, append an ADR to `docs/ARCHITECTURE.md`; don't rewrite old ones.
- **Never run `--remote` D1 commands or `wrangler deploy`** unless the user explicitly asks.

## Code map
- `src/worker/app.ts`: all routes and middleware order (headers, no-store, CSRF, body limit, rate limit).
- `src/worker/db.ts`: every SQL query. Note that D1 allows at most 100 bound parameters per query.
- `src/worker/session.ts`: signed-cookie sessions (`cashier` / `admin` roles).
- `src/worker/report.ts`, `csv.ts`, `xlsx.ts`: the report and the exports.
- `src/client/cashier.ts`, `admin.ts`: UI classes (state + `render()`), with dependencies injected for tests.
- `src/shared/inventory.ts`: purchase-unit ↔ sale-unit math and variance.

## Testing notes
- Worker tests call `createApp().fetch(request, env)` through `test/worker/helpers.ts`. Use `testEnv({...})` to override vars and bindings. `freshIp()` avoids tripping the login rate limiter.
- Each worker test file gets migrations from `test/worker/setup.ts`. Call `resetDb()` in `beforeEach`.
- Client tests use the `FakeServer` in `test/client/fake-api.ts`.
- E2E tests share one database and run serially, so assert on **relative** stock changes, not absolute numbers.

## Additional guardrails
<!-- Add project-specific rules below. -->
