-- Starter menu. PRICES ARE PLACEHOLDERS: confirm them on the /admin page before the event.
-- Starting quantities are 0; enter what was purchased on the /admin page.
-- Safe to run more than once (existing names are left untouched).
INSERT OR IGNORE INTO items (name, category, price_cents, sale_unit, purchase_unit, units_per_purchase, sort_order) VALUES
  ('Beer',          'bar',   600, 'can',   'can',    1, 10),
  ('Wine',          'bar',   800, 'glass', 'bottle', 5, 20),
  ('Champagne',     'bar',   900, 'glass', 'bottle', 6, 30),
  ('Hot Chocolate', 'hot',   300, 'cup',   'cup',    1, 40),
  ('Coffee',        'hot',   200, 'cup',   'cup',    1, 50),
  ('Tea',           'hot',   200, 'cup',   'cup',    1, 60),
  ('Apple Cider',   'hot',   300, 'cup',   'cup',    1, 70),
  ('Chips',         'snack', 200, 'bag',   'bag',    1, 80),
  ('Cookies',       'snack', 200, 'each',  'each',   1, 90);
