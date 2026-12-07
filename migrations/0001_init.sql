-- Gala Bar Tracker: initial schema.
-- Money is always stored as integer cents. Timestamps are ISO-8601 UTC strings.

CREATE TABLE items (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  name               TEXT    NOT NULL UNIQUE,
  category           TEXT    NOT NULL CHECK (category IN ('bar', 'hot', 'snack')),
  price_cents        INTEGER NOT NULL CHECK (price_cents >= 0),
  -- What one button tap sells (glass, can, cup, bag, ...).
  sale_unit          TEXT    NOT NULL,
  -- What the item is bought and counted in (bottle, can, cup, ...).
  purchase_unit      TEXT    NOT NULL,
  -- How many sale units come out of one purchase unit (wine bottle = 5 glasses).
  units_per_purchase INTEGER NOT NULL DEFAULT 1 CHECK (units_per_purchase >= 1),
  -- Starting inventory and end-of-night physical count, in purchase units.
  starting_qty       REAL    NOT NULL DEFAULT 0 CHECK (starting_qty >= 0),
  ending_count       REAL             CHECK (ending_count IS NULL OR ending_count >= 0),
  active             INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  sort_order         INTEGER NOT NULL DEFAULT 0,
  created_at         TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at         TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE sales (
  -- Client-generated UUID: doubles as the idempotency key for retries/double taps.
  id          TEXT    PRIMARY KEY,
  cashier     TEXT    NOT NULL,
  device_id   TEXT    NOT NULL,
  total_cents INTEGER NOT NULL CHECK (total_cents >= 0),
  item_count  INTEGER NOT NULL CHECK (item_count > 0),
  created_at  TEXT    NOT NULL,
  voided_at   TEXT,
  voided_by   TEXT
);

CREATE INDEX idx_sales_created        ON sales (created_at DESC);
CREATE INDEX idx_sales_device_created ON sales (device_id, created_at DESC);

CREATE TABLE sale_lines (
  sale_id          TEXT    NOT NULL REFERENCES sales (id),
  item_id          INTEGER NOT NULL REFERENCES items (id),
  -- Name and price are snapshotted so later edits never rewrite history.
  item_name        TEXT    NOT NULL,
  qty              INTEGER NOT NULL CHECK (qty > 0),
  unit_price_cents INTEGER NOT NULL CHECK (unit_price_cents >= 0),
  line_total_cents INTEGER NOT NULL CHECK (line_total_cents >= 0),
  PRIMARY KEY (sale_id, item_id)
);

CREATE INDEX idx_sale_lines_item ON sale_lines (item_id);
