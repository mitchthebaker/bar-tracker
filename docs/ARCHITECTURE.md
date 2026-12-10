# Architecture & Decision Record

Gala Bar Tracker is a phone-friendly tally and inventory app for the ice skating gala bar. Cashiers tap items, see the total to charge on Venmo, and record the sale. Organizers manage stock and export a reconciliation spreadsheet at the end of the night. **It never handles payment.**

## System overview

```
 Cashier phones (2–4)            Organizer laptop/phone
   /  (index.html)                 /admin  (admin.html)
        │                                │
        └──────────── HTTPS ─────────────┘
                        │
              Cloudflare edge (one Worker)
     ┌──────────────────┴───────────────────────┐
     │ Static assets: public/  (HTML/CSS/JS)    │  served directly, no Worker cost
     │ /api/*  → Hono app (src/worker)          │
     │    ├─ rate limiting (Workers RL binding) │
     │    ├─ signed-cookie sessions             │
     │    ├─ zod validation                     │
     │    └─ D1 (SQLite) ── items, sales,       │
     │                       sale_lines         │
     └──────────────────────────────────────────┘
```

| Path | Purpose |
|---|---|
| `src/worker/` | API: routes (`app.ts`), data access (`db.ts`), sessions, rate limits, CSV/XLSX export |
| `src/client/` | Browser code: cashier screen, admin page, cart, API client, DOM helper |
| `src/shared/` | Code used on both sides: money, categories, inventory math, unit plurals, types |
| `migrations/` | D1 schema (applied by `wrangler d1 migrations apply`) |
| `seeds/menu.sql` | Starter menu (placeholder prices) |
| `public/` | HTML, CSS, `_headers` (CSP). `public/assets/` is build output |
| `test/` | Vitest: `worker/` + `shared/` run inside workerd, `client/` runs in happy-dom |
| `e2e/` | Playwright specs against a real local Worker + D1 |

### Data model

- **items**: menu and stock. `price_cents`, `sale_unit` (glass), `purchase_unit` (bottle), `units_per_purchase` (5), `starting_qty` and `ending_count` (in purchase units), `active`, `sort_order`.
- **sales**: one row per transaction. The `id` is a client-generated UUID. Stores `cashier`, `device_id`, `total_cents`, `item_count`, `created_at`, and `voided_at`/`voided_by`.
- **sale_lines**: the items in a sale, with `item_name` and `unit_price_cents` copied in at the time of sale.

The amount sold and the stock remaining are **calculated** from `sale_lines` of sales that aren't voided. They're never stored as running counters.

---

## Decisions

Each decision lists the context, the choice made, and the consequences. Add new entries at the end. Don't rewrite old ones: mark them *Superseded by ADR-N* instead.

### ADR-001: Cloudflare Workers (with static assets) instead of Flask + Render
- **Context:** The organizer already uses Cloudflare Pages and doesn't want to set up Render. Pages can't run Python/Flask, Python Workers are still maturing, and they don't support Flask or the MongoDB driver.
- **Decision:** Use a single Cloudflare **Worker** with **Workers Static Assets**. HTML/CSS/JS is served from the edge and only `/api/*` runs Worker code (`run_worker_first`). Cloudflare now steers new projects to Workers rather than Pages Functions. Both are in the same dashboard and account, and the Worker supports the D1 and Rate Limiting bindings.
- **Consequences:** One `wrangler deploy` ships everything. The backend is TypeScript, not Python. It fits the free tier at this scale.

### ADR-002: Cloudflare D1 (SQLite) instead of MongoDB
- **Context:** MongoDB's HTTP Data API is retired and Workers can't use the Python driver. The data is small and relational (items ↔ sales ↔ lines), and we need atomic multi-row writes.
- **Decision:** Use D1. Write each sale and its lines with `db.batch()`, which runs as a single transaction.
- **Consequences:** We get SQL joins for the reports and no external database account. D1 limits a query to 100 bound parameters, so large exports are loaded in chunks (`hydrateSalesInChunks`).

### ADR-003: Hono + zod for the API
- **Decision:** Hono is small, built for Workers, and includes cookie, CSRF, secure-headers and body-limit middleware. zod validates every request body. Requests must be `Content-Type: application/json`.
- **Consequences:** Invalid input gets a 400 with `{error, details[]}`. All errors go through one `onError` handler, so internal errors never reach the client (they get a generic 500 and are logged).

### ADR-004: Vanilla TypeScript frontend, no framework
- **Context:** The app is one screen with a cart plus an admin form. React or Next.js would add weight and a build pipeline without adding anything we need.
- **Decision:** Use plain TS classes (`CashierApp`, `AdminApp`) that re-render from state, with a tiny `h()` element builder. esbuild bundles them into `public/assets/` (about 10 KB each).
- **Consequences:** Pages load fast on venue Wi-Fi. `h()` only inserts text nodes, never `innerHTML`, so names can't inject markup. Re-rendering would wipe what someone has typed, so typed values are kept and restored (`draftName`, `drafts`/`snapshotForm`).

### ADR-005: Money in integer cents, and the server sets prices
- **Decision:** Every amount is stored as integer cents. The client sends only `{itemId, qty}`. The server looks up prices and computes the total, and copies each item's name and price into `sale_lines`.
- **Consequences:** A modified client can't change prices. Changing a price mid-event doesn't rewrite earlier sales. The total on the cashier screen is a preview, and the confirmation banner shows the server's total.

### ADR-006: Purchase units vs. sale units (pours)
- **Context:** Wine and champagne are bought by the bottle and sold by the glass.
- **Decision:** Each item has `units_per_purchase`. Starting stock and the end-of-night count are entered in **purchase units** (and can be fractional, like 2.5 bottles). Sales are counted in **sale units**. The seed menu uses:
  - Wine: a 5 oz pour, so a 750 ml bottle (25.4 oz) gives **5 glasses**.
  - Champagne: a 4 oz flute pour, so **6 glasses per bottle**. This leaves room for foam and over-pours.
  - Beer, hot drinks and snacks: 1 sale unit per purchase unit (cans, cups, bags, each).
- **Consequences:** The reconciliation shows sold (glasses), sold (bottles), expected remaining, counted remaining and the variance. Organizers can change the ratio per item on `/admin`.

### ADR-007: Calculate inventory from sales, don't keep counters
- **Decision:** Remaining stock = `floor(starting_qty × units_per_purchase) − SUM(qty of non-voided lines)`, computed on read.
- **Consequences:** Counters can't drift. A void is just a flag. Editing starting stock immediately fixes every figure. The cost is one aggregate query per menu load, which is trivial at this scale.

### ADR-008: Sales are idempotent via a client-generated UUID
- **Context:** Cashiers double-tap, and a request can time out after the server has already saved the sale.
- **Decision:** The client generates `sale.id` (`crypto.randomUUID()`) when "Record sale" is first tapped. It **reuses** that id on retries until a send succeeds, and starts a new one as soon as the cart changes. The server checks first, and the primary key is the final guard: if a concurrent insert of the same id loses, the transaction rolls back and the server returns the sale that won.
- **Consequences:** The same sale can never be counted twice. Reusing an id from a different device returns 409.

### ADR-009: Voids instead of deletes
- **Decision:** A void sets `voided_at` and `voided_by`. Voided sales are excluded from stock and revenue but stay in the exports (marked `VOIDED`). Cashiers can void only sales made on their own device (matched by device ID). The admin can void any sale.
- **Consequences:** There's a full audit trail. Cashiers can fix a mis-tap themselves.

### ADR-010: Shared PINs and signed cookies instead of user accounts or Turnstile
- **Context:** The site is public, but cashiers are volunteers on their own phones and the line moves fast. A CAPTCHA on every sale is unacceptable.
- **Decision:**
  - The **Event PIN** plus the cashier's name, entered once per phone, starts a 16-hour cashier session.
  - A separate **Admin PIN** unlocks `/admin`.
  - Sessions are HMAC-SHA256-signed cookies (`HttpOnly; Secure; SameSite=Strict`) holding the role, name, a random device ID and the expiry. Nothing is stored on the server.
  - PINs are compared in constant time (HMAC both values, then compare the digests).
- **Consequences:** No passwords to manage. Each sale is tagged with the cashier name and device. To change a PIN, run `wrangler secret put` again. Rotating `SESSION_SECRET` signs everyone out. Turnstile could still be added to the one-time PIN screen later without slowing sales.

### ADR-011: Rate limiting with Workers Rate Limiting bindings
- **Decision:**
  - `LOGIN_LIMITER` allows 10 PIN attempts per minute **per IP**.
  - `API_LIMITER` allows 120 requests per minute **per signed-in device**. Without a valid session, it falls back to per IP.
- **Why per device:** Every phone on the venue Wi-Fi shares one public IP, so a per-IP API limit would throttle the whole bar.
- **Consequences:** The limits live in `wrangler.jsonc`. With a 4-digit PIN, 10 attempts a minute is a speed bump, not a wall, so use a 6+ digit event PIN. If the bindings aren't configured, requests are allowed.

### ADR-012: Browser security headers and CSRF
- **Decision:**
  - `public/_headers` sets a strict CSP (`script-src 'self'`, no inline scripts), `frame-ancestors 'none'`, `nosniff`, `no-referrer` and `noindex`.
  - API responses add Hono `secureHeaders` and `Cache-Control: no-store`.
  - CSRF has three layers: `SameSite=Strict` cookies, JSON-only bodies, and Hono's `csrf()` check (Origin / Sec-Fetch-Site).
  - Request bodies are capped at 16 KB.

### ADR-013: Selling past zero stock is allowed
- **Decision:** Low and out-of-stock items get a warning on their button, but are never blocked.
- **Why:** If the cashier is holding the can, the physical stock is the truth. A data-entry mistake shouldn't stop the line. The variance column will show the discrepancy.

### ADR-014: A hand-written XLSX writer, with CSV formula-injection protection
- **Context:** Popular spreadsheet libraries assume Node's filesystem or are heavy.
- **Decision:** `src/worker/xlsx.ts` writes the minimal Office Open XML parts (inline strings, bold header, `$` and `0.00` number formats, frozen header row) and zips them with `fflate`. CSV text cells starting with `= + - @ \t \r` get a `'` prefix.
- **Consequences:** The workbook opens in Excel, Numbers and Google Sheets (via upload). It has three sheets: Reconciliation, Sales and Line Items. The same three tables are available as CSV.

### ADR-015: Times are stored in UTC and exported in the event's time zone
- **Decision:** Timestamps are stored as ISO-8601 UTC. Exports include local time using `EVENT_TIMEZONE` (default `America/New_York`). The sales sheet also includes UTC.

### ADR-016: Testing strategy
- **Unit and integration (Vitest):**
  - The `worker` project runs inside the real Workers runtime (`@cloudflare/vitest-plugin`) with a real local D1 and the rate-limit bindings from `wrangler.jsonc`.
  - The `client` project runs the UI classes against happy-dom with a scripted fake API.
  - Coverage uses Istanbul, with thresholds at **100%** for lines, branches, functions and statements. Only `entry-*.ts` (browser wiring) and `env.ts` (types) are excluded. The e2e suite covers the entry files.
- **End-to-end (Playwright):**
  - `scripts/e2e-server.sh` starts `wrangler dev` against a fresh local D1, applies the migrations, seed and stock fixtures, and uses fixed test PINs.
  - Specs run serially on a Pixel 7 profile, including two concurrent cashier contexts.
  - The PIN rate-limit spec runs last, through project dependencies.
- **Consequences:** `pnpm run check` runs typecheck, unit coverage and e2e together. Tests never touch the remote database.

### ADR-017: npm `legacy-peer-deps` — *Superseded by ADR-018*
- **Context:** npm 10 crashes (`Cannot read properties of null (reading 'edgesOut')`) while resolving vitest 4's optional peer dependencies.
- **Decision:** `.npmrc` sets `legacy-peer-deps=true`. Revisit this when upgrading npm or vitest.

### ADR-018: pnpm as the package manager
- **Context:** The project owner prefers pnpm. It also avoids the npm 10 peer-resolution crash from ADR-017, so the `legacy-peer-deps` workaround is gone.
- **Decision:** Use pnpm only. `package.json` pins it via `packageManager` (Corepack picks this up), and `pnpm-lock.yaml` is the lockfile. pnpm 10 blocks dependency install scripts by default, so the allowlist (`onlyBuiltDependencies`) permits them only for `esbuild`, `workerd` (native binaries needed by the build and Wrangler) and `sharp` (pulled in by miniflare). Scripts call `pnpm run` / `pnpm exec`, including Wrangler's `build.command`. `@playwright/test` is pinned to an exact version so the test runner matches the installed browsers.
- **Consequences:** Installs are faster and stricter. Packages can't use dependencies they don't declare. A new dependency that needs an install script must be added to `onlyBuiltDependencies`.

### ADR-019: The pnpm allowlist lives in `package.json`, not `pnpm-workspace.yaml`
- **Context:** ADR-018 put `onlyBuiltDependencies` in a settings-only `pnpm-workspace.yaml`. pnpm 10 accepts that, but pnpm 9 treats any `pnpm-workspace.yaml` as a monorepo definition and stops with `ERROR packages field missing or empty`. Anyone whose global pnpm was 9 (without Corepack enabled) couldn't install.
- **Decision:** Move the allowlist to the `pnpm.onlyBuiltDependencies` field in `package.json`, which pnpm 9 and 10 both read, and delete `pnpm-workspace.yaml`. Lower `engines.pnpm` to `>=9`. `packageManager` still pins 10.28.0 for anyone using Corepack.
- **Consequences:** A fresh install with the frozen lockfile works on pnpm 9.15 and 10.28, and the test suite passes on both. pnpm 11 may stop reading settings from `package.json`, so revisit this on a major pnpm upgrade.

---

## Known limitations and future ideas
- **Offline mode:** Not built, because the venue Wi-Fi is reliable. If needed, queue unsent sales in `localStorage`. The idempotent IDs (ADR-008) already make retries safe.
- **Venmo QR code:** We could show a QR code for the Venmo profile. Prefilling the amount through a link isn't reliable, so don't depend on it.
- **Direct Google Sheets sync:** It needs a Google service account. Downloading the `.xlsx` and uploading it to Sheets does the same job.
- **Per-cashier PINs:** If needed, swap the shared Event PIN for a `cashiers` table. Sessions already carry a name and a device ID.
