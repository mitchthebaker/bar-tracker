-- Events (ADR-023): each event has its own menu, stock and sales, so a test
-- event never touches the real one. Everything recorded so far becomes event 1.

CREATE TABLE events (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT    NOT NULL UNIQUE,
  created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  -- Archived events are hidden from the admin's event picker and can't be signed
  -- into. Events are never deleted, because their sales never are.
  archived_at TEXT
);

INSERT INTO events (id, name) VALUES (1, 'Holiday Show');

-- Item names were unique across the whole table; now they're unique per event,
-- so every event can have its own "Beer". SQLite can't drop a constraint, so
-- items is rebuilt with the same ids. D1 won't drop a table that others still
-- reference, so its two child tables are rebuilt alongside it (rows copied
-- exactly, nothing changed), and dropped first.

CREATE TABLE items_new (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id           INTEGER NOT NULL REFERENCES events (id),
  name               TEXT    NOT NULL,
  category           TEXT    NOT NULL CHECK (category IN ('bar', 'hot', 'snack')),
  price_cents        INTEGER NOT NULL CHECK (price_cents >= 0),
  sale_unit          TEXT    NOT NULL,
  purchase_unit      TEXT    NOT NULL,
  units_per_purchase INTEGER NOT NULL DEFAULT 1 CHECK (units_per_purchase >= 1),
  starting_qty       REAL    NOT NULL DEFAULT 0 CHECK (starting_qty >= 0),
  ending_count       REAL             CHECK (ending_count IS NULL OR ending_count >= 0),
  active             INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  sort_order         INTEGER NOT NULL DEFAULT 0,
  created_at         TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at         TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  icon               TEXT,
  UNIQUE (event_id, name)
);
INSERT INTO items_new (id, event_id, name, category, price_cents, sale_unit, purchase_unit, units_per_purchase,
                       starting_qty, ending_count, active, sort_order, created_at, updated_at, icon)
SELECT id, 1, name, category, price_cents, sale_unit, purchase_unit, units_per_purchase,
       starting_qty, ending_count, active, sort_order, created_at, updated_at, icon
  FROM items;

CREATE TABLE sale_lines_new (
  sale_id          TEXT    NOT NULL REFERENCES sales (id),
  item_id          INTEGER NOT NULL REFERENCES items_new (id),
  item_name        TEXT    NOT NULL,
  qty              INTEGER NOT NULL CHECK (qty > 0),
  unit_price_cents INTEGER NOT NULL CHECK (unit_price_cents >= 0),
  line_total_cents INTEGER NOT NULL CHECK (line_total_cents >= 0),
  PRIMARY KEY (sale_id, item_id)
);
INSERT INTO sale_lines_new SELECT sale_id, item_id, item_name, qty, unit_price_cents, line_total_cents FROM sale_lines;

CREATE TABLE item_images_new (
  item_id      INTEGER PRIMARY KEY REFERENCES items_new (id) ON DELETE CASCADE,
  content_type TEXT    NOT NULL CHECK (content_type IN ('image/jpeg', 'image/png', 'image/webp')),
  data         BLOB    NOT NULL,
  updated_at   TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
INSERT INTO item_images_new SELECT item_id, content_type, data, updated_at FROM item_images;

DROP TABLE sale_lines;
DROP TABLE item_images;
DROP TABLE items;
-- Renaming also updates the references in sale_lines_new and item_images_new.
ALTER TABLE items_new RENAME TO items;
ALTER TABLE sale_lines_new RENAME TO sale_lines;
ALTER TABLE item_images_new RENAME TO item_images;
CREATE INDEX idx_sale_lines_item ON sale_lines (item_id);
CREATE INDEX idx_items_event ON items (event_id, sort_order);

-- Sales and event PINs belong to an event too. (A column added with ALTER TABLE
-- can't be NOT NULL with a foreign key; the app always sets it.)
ALTER TABLE sales ADD COLUMN event_id INTEGER REFERENCES events (id);
UPDATE sales SET event_id = 1;
CREATE INDEX idx_sales_event_created ON sales (event_id, created_at DESC);

-- Set for event (cashier) PINs; NULL for admin PINs, which work for every event.
ALTER TABLE access_pins ADD COLUMN event_id INTEGER REFERENCES events (id);
UPDATE access_pins SET event_id = 1 WHERE role = 'cashier';
