# Bar Tracker

A phone-friendly tally and inventory tracker for an event bar or concession stand. One deployment can hold several events (for example the real show plus a test event), each with its own menu, stock, sales and event PINs.

- **Cashiers** (`/`): enter the event PIN and their name once. Then tap drinks and snacks, read the big total aloud ("$22 on Venmo, please"), and tap **Paid: Record sale**. Mis-taps can be voided from *Show my recent sales*.
- **Organizers** (`/admin`): enter starting stock, set prices and pour ratios, add or hide items, pick item icons or upload photos, void sales, create and revoke **event and admin PINs**, create test events, enter the end-of-night count, and **export to Excel or CSV** to compare what was purchased against what was sold.

Payment happens in Venmo; this app only tallies and tracks.

## Quick start (local)
Requires Node 22+ and pnpm 9 or newer. Running `corepack enable` once makes `pnpm` use the exact version pinned in `package.json` (10.28.0).
```bash
pnpm install
cp .dev.vars.example .dev.vars        # sets local PINs: event 2468, admin 135790
pnpm run db:migrate:local
pnpm run db:seed:local                 # starter menu with PLACEHOLDER prices
pnpm run dev
```
Open http://localhost:8787. To use the admin page, open http://localhost:8787/admin.

## Before the event
1. On `/admin`, set the real **prices** and **starting stock** for each item.
2. Check the pour ratios. The seeds use wine at 5 glasses per bottle (5 oz pours) and champagne at 6 per bottle (4 oz flutes).
3. On `/admin` → **Access**, create an event PIN (leave the PIN blank for a random 6 digits) and share it with cashiers only. It's shown once. If it leaks, revoke it there: every phone that used it is signed out. Create an admin PIN for each other organizer; its label is their name in the audit trail.
4. Set `VENMO_HANDLE` in `wrangler.jsonc` so it shows next to the total.
5. Optional: give items pictures. Each item shows an icon picked from its name; choose a different one under **Picture** on the item, or tap **Upload photo** to use your own (the photo is shrunk on the phone before upload).

## Practising with a test event
1. On `/admin` → **Overview**, scroll to **New event**, enter a name (e.g. "Test event") and tap **Create event**. It starts with the default menu and no stock.
2. With the test event picked in the **Event** dropdown, change items and stock as you like, and on **Access** create an event PIN for it.
3. Sign in on a phone with that PIN to ring up practice sales. They only count toward the test event.
4. When you're done, tap **Archive event**: its PINs stop working and its cashiers are signed out. The real event is never touched.

The event dropdown also decides which event the Overview, Inventory, Sales, Access and exports show. `EVENT_NAME` in `wrangler.jsonc` only titles the sign-in screen; after sign-in, the app shows the event's own name (rename it under **This event**).

## After the event
1. Count what's left and enter it in **End-of-night count** on each item, in bottles, cans, cups or bags.
2. Click **Download Excel (.xlsx)**. The *Reconciliation* sheet shows purchased, sold, expected remaining, counted and variance per item, plus revenue. To use Google Sheets, upload the file (File → Import).

## Testing
```bash
pnpm run typecheck
pnpm run test:coverage   # 100% line/branch/function/statement coverage enforced
pnpm run test:e2e        # Playwright, phone viewport, real local Worker + D1
pnpm run check           # everything
```

## Deploying (Cloudflare)
We'll finalize hosting later. Roughly:
```bash
pnpm exec wrangler login
pnpm exec wrangler d1 create bar-tracker       # copy the database_id into wrangler.jsonc
pnpm run db:migrate:remote && pnpm run db:seed:remote
pnpm exec wrangler secret put ADMIN_PIN             # your recovery admin PIN, 6+ digits
pnpm exec wrangler secret put SESSION_SECRET        # e.g. `openssl rand -base64 32`
pnpm run deploy
```
Then sign in at `/admin` with `ADMIN_PIN` and create event PINs (and any extra admin PINs) on the **Access** tab.

About the secrets:
- `ADMIN_PIN` always works and can't be revoked from the app, so you can't lock yourself out. Change it with `wrangler secret put ADMIN_PIN`.
- `EVENT_PIN` is optional. If it's set, it also signs cashiers in (to the oldest event that isn't archived); `wrangler secret delete EVENT_PIN` once you use PINs from the admin page.
- `SESSION_SECRET` signs sessions and keys the stored PIN hashes. Rotating it signs everyone out **and invalidates every PIN created on the admin page**; sign in with `ADMIN_PIN` and create new ones.

## Docs
- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md): system design and decision records (ADRs).
- [`CLAUDE.md`](CLAUDE.md): working rules and guardrails for contributors and Claude.
