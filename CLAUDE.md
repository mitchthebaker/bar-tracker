# CLAUDE.md

Guidance for Claude (and humans) working in this repository. Read `docs/ARCHITECTURE.md` before making structural changes.

## What this is
This is a phone-first bar tally and inventory tracker for events (first up: the holiday show). One database holds several events (e.g. a test event), each with its own menu, stock, sales and event PINs (ADR-023). Cashiers tap items, see the total to charge on Venmo, and record the sale. Organizers manage stock and export a reconciliation spreadsheet. **It never processes payments.**

Stack: Cloudflare Workers (static assets + Hono API), D1 (SQLite), React + shadcn/ui + Tailwind v4 frontend bundled by esbuild, Vitest (+ Testing Library), and Playwright.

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
- **Build UI with React and the shadcn/ui components** in `src/client/components/ui` (add more with `pnpm dlx shadcn@latest add <name>`). Never use `dangerouslySetInnerHTML`. No inline scripts or `<style>` tags, because the CSP in `public/_headers` blocks them; avoid Radix pieces that inject styles at runtime (Dialog, Select, Popover, DropdownMenu: anything using `react-remove-scroll`). The e2e suite fails on CSP violations.
- **Use native `<select>` via `NativeSelect`**, not the Radix Select, for the same reason (and it's better on phones).
- **Validate every request body with zod** in `src/worker/schemas.ts`. Partial-update schemas must not have `.default()` values (a PATCH would reset fields; this bug has happened before).
- **No new secrets in code or `wrangler.jsonc`.** `ADMIN_PIN` (recovery), optional `EVENT_PIN` and `SESSION_SECRET` are Worker secrets (`.dev.vars` locally; that file is gitignored). PINs created on `/admin` are stored only as HMAC hashes keyed by `SESSION_SECRET`; never store or log a plaintext PIN.
- **Keep the cashier UI fast to use:** tap targets at least 44 px, the total always visible, and no confirmation step on the normal sale path.
- **Use pnpm only.** Don't add `package-lock.json`, `yarn.lock` or `.npmrc` tweaks. Use `pnpm add` / `pnpm add -D`, commit `pnpm-lock.yaml`, and add any dependency whose install script must run to `pnpm.onlyBuiltDependencies` in `package.json`. Don't add a `pnpm-workspace.yaml` without a `packages` list, because pnpm 9 refuses to install with one (see ADR-019). Keep `@playwright/test` pinned to an exact version so it matches the installed browsers.
- **Keep dependencies minimal.** Ask before adding a runtime dependency. The Worker bundle must stay Workers-compatible (no Node fs/net).
- **Record decisions.** For an architectural decision, append an ADR to `docs/ARCHITECTURE.md`; don't rewrite old ones.
- **Never run `--remote` D1 commands or `wrangler deploy`** unless the user explicitly asks.

## Code map
- `src/worker/app.ts`: all routes and middleware order (headers, no-store, CSRF, body limit, rate limit). Per-event admin routes live under `/api/admin/events/:eventId/...`; routes for one item, sale or PIN use its global id.
- `src/worker/db.ts`: every SQL query. Note that D1 allows at most 100 bound parameters per query.
- `src/worker/session.ts`: signed-cookie sessions (`cashier` / `admin` roles); a session started with a stored PIN carries its `pinId` and ends when that PIN is revoked. Cashier sessions carry the `eventId` of their PIN and end when the event is archived.
- `src/worker/report.ts`, `csv.ts`, `xlsx.ts`: the report and the exports (per event).
- `src/worker/default-menu.ts`: the menu a new event starts with. Keep it in step with `seeds/menu.sql` (a test checks).
- `src/client/admin/events.tsx`: the event picker and the rename/archive/create cards.
- `src/client/cashier/`, `admin/`: a `store.ts` (state + actions, dependencies injected for tests) and React views that render it via `useStore`.
- `src/client/components/ui/`: vendored shadcn/ui components (sized for 44 px tap targets). `src/client/styles.css`: Tailwind + theme tokens.
- `src/shared/inventory.ts`: purchase-unit ↔ sale-unit math and variance.
- `src/shared/icons.ts` + `src/client/components/item-visual.tsx`: item icons (and `guessIcon`) and the photo-or-icon picture. Photos live in D1 `item_images` (ADR-022); `src/client/admin/shrink-image.ts` shrinks them in the browser before upload.

## Testing notes
- Worker tests call `createApp().fetch(request, env)` through `test/worker/helpers.ts`. Use `testEnv({...})` to override vars and bindings. `freshIp()` avoids tripping the login rate limiter.
- Each worker test file gets migrations from `test/worker/setup.ts`. Call `resetDb()` in `beforeEach`.
- Client tests render components with Testing Library + `user-event` against the `FakeServer` in `test/client/fake-api.ts`. Use `user-event` (not `fireEvent`) for Radix tabs. happy-dom doesn't apply CSS, so check visual behaviour (hidden panels, layout) in e2e.
- E2E tests share one database and run serially, so assert on **relative** stock changes, not absolute numbers.

## Additional guardrails
<!-- Add project-specific rules below. -->
