-- Starter menu for the first event (event 1). PRICES ARE PLACEHOLDERS: confirm them on the /admin page before the event.
-- New events created on /admin start with the same menu (src/worker/default-menu.ts; a test keeps the two in step).
-- Starting quantities are 0; enter what was purchased on the /admin page.
-- Safe to run more than once (existing names are left untouched).
INSERT OR IGNORE INTO items (event_id, name, category, price_cents, sale_unit, purchase_unit, units_per_purchase, sort_order) VALUES
  (1, 'Beer',          'bar',   600, 'can',   'can',    1, 10),
  (1, 'Wine',          'bar',   800, 'glass', 'bottle', 5, 20),
  (1, 'Champagne',     'bar',   900, 'glass', 'bottle', 6, 30),
  (1, 'Hot Chocolate', 'hot',   300, 'cup',   'cup',    1, 40),
  (1, 'Coffee',        'hot',   200, 'cup',   'cup',    1, 50),
  (1, 'Tea',           'hot',   200, 'cup',   'cup',    1, 60),
  (1, 'Apple Cider',   'hot',   300, 'cup',   'cup',    1, 70),
  (1, 'Chips',         'snack', 200, 'bag',   'bag',    1, 80),
  (1, 'Cookies',       'snack', 200, 'each',  'each',   1, 90);
