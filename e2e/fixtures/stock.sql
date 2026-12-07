-- Starting stock for end-to-end tests.
UPDATE items SET starting_qty = 48 WHERE name = 'Beer';
UPDATE items SET starting_qty = 12 WHERE name = 'Wine';
UPDATE items SET starting_qty = 6  WHERE name = 'Champagne';
UPDATE items SET starting_qty = 100 WHERE category IN ('hot', 'snack');
UPDATE items SET starting_qty = 3  WHERE name = 'Cookies';
