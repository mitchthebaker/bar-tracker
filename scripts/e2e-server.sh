#!/usr/bin/env bash
# Starts a throwaway local server for Playwright: fresh local D1 database,
# migrations + seed applied, fixed test PINs. Never touches production.
set -euo pipefail
export WRANGLER_SEND_METRICS=false
STATE_DIR=".wrangler/e2e-state"
PORT="${E2E_PORT:-8788}"
rm -rf "$STATE_DIR"
pnpm exec wrangler d1 migrations apply DB --local --persist-to "$STATE_DIR" >/dev/null
pnpm exec wrangler d1 execute DB --local --persist-to "$STATE_DIR" --file seeds/menu.sql >/dev/null
pnpm exec wrangler d1 execute DB --local --persist-to "$STATE_DIR" --file e2e/fixtures/stock.sql >/dev/null
exec pnpm exec wrangler dev --port "$PORT" --ip localhost --persist-to "$STATE_DIR" --show-interactive-dev-session=false \
  --var EVENT_PIN:2468 --var ADMIN_PIN:135790 --var SESSION_SECRET:e2e-secret-not-for-production \
  --var VENMO_HANDLE:HolidayBar --var EVENT_NAME:"E2E Show"
