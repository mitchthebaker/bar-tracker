# Gala Bar Tracker

A phone-friendly tally and inventory tracker for the ice skating gala bar.

- **Cashiers** (`/`): enter the event PIN and their name once. Then tap drinks and snacks, read the big total aloud ("$22 on Venmo, please"), and tap **Paid — Record sale**. Mis-taps can be voided from *Show my recent sales*.
- **Organizers** (`/admin`): enter starting stock, set prices and pour ratios, add or hide items, void sales, enter the end-of-night count, and **export to Excel or CSV** to compare what was purchased against what was sold.

Payment happens in Venmo; this app only tallies and tracks.

## Quick start (local)
Requires Node 22+.
```bash
npm install
cp .dev.vars.example .dev.vars        # sets local PINs: event 2468, admin 135790
npm run db:migrate:local
npm run db:seed:local                 # starter menu with PLACEHOLDER prices
npm run dev
```
Open http://localhost:8787. To use the admin page, open http://localhost:8787/admin.

## Before the event
1. On `/admin`, set the real **prices** and **starting stock** for each item.
2. Check the pour ratios. The seeds use wine at 5 glasses per bottle (5 oz pours) and champagne at 6 per bottle (4 oz flutes).
3. Pick a 6+ digit event PIN and share it with cashiers only.
4. Set `VENMO_HANDLE` in `wrangler.jsonc` so it shows next to the total.

## After the event
1. Count what's left and enter it in **End-of-night count** on each item, in bottles, cans, cups or bags.
2. Click **Download Excel (.xlsx)**. The *Reconciliation* sheet shows purchased, sold, expected remaining, counted and variance per item, plus revenue. To use Google Sheets, upload the file (File → Import).

## Testing
```bash
npm run typecheck
npm run test:coverage   # 100% line/branch/function/statement coverage enforced
npm run test:e2e        # Playwright, phone viewport, real local Worker + D1
npm run check           # everything
```

## Deploying (Cloudflare)
We'll finalize hosting later. Roughly:
```bash
npx wrangler login
npx wrangler d1 create gala-bar-tracker       # copy the database_id into wrangler.jsonc
npm run db:migrate:remote && npm run db:seed:remote
npx wrangler secret put EVENT_PIN
npx wrangler secret put ADMIN_PIN
npx wrangler secret put SESSION_SECRET        # e.g. `openssl rand -base64 32`
npm run deploy
```

## Docs
- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md): system design and decision records (ADRs).
- [`CLAUDE.md`](CLAUDE.md): working rules and guardrails for contributors and Claude.
