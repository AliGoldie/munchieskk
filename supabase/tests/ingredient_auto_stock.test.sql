-- Regression test for 20261228000000_ingredient_auto_stock.sql.
-- Run via `npm run test:db`. One transaction, rolled back.
BEGIN;

DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
END $$;

CREATE TABLE orders (
  id text PRIMARY KEY, channel text DEFAULT 'web', status text NOT NULL DEFAULT 'PENDING',
  items jsonb, cancel_reason text, cancel_note text
);
CREATE TABLE menu_items (id text PRIMARY KEY, category text, loyverse_item_id text);
CREATE TABLE swap_slots (menu_item_id text, slot_no integer, default_meat text, kind text, pick_category text);
CREATE TABLE waste_log (order_id text, item_id text, quantity integer);
CREATE FUNCTION public.is_admin() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT true $$;

\i supabase/migrations/20260911000000_add_ingredients_and_recipes.sql

INSERT INTO ingredients (name, stock_quantity)
SELECT n, 100 FROM unnest(ARRAY['Part 1','Part 2','Part 3','Part 4','Part 5','Meat A','Meat B',
  'Meat D','Meat C','Part 6']) AS n;

INSERT INTO menu_items VALUES
  ('bbqbeef','BBQ','LV-1'), ('big','PREMIUM',NULL), ('bae','PREMIUM',NULL), ('chix','PREMIUM',NULL),
  ('kawan','PLATTERS',NULL), ('monsta','PLATTERS',NULL);
INSERT INTO swap_slots VALUES
  ('bbqbeef',1,'beef','bbq',NULL), ('big',1,'beef','premium',NULL), ('bae',1,'beef','premium',NULL),
  ('kawan',1,'beef','bbq',NULL), ('kawan',2,'beef','bbq',NULL),
  ('monsta',1,'beef','premium','PREMIUM'), ('monsta',2,'beef','premium','PREMIUM');

INSERT INTO recipe_items (parent_type, parent_id, ingredient_id, quantity_per_unit)
SELECT r.t, r.p, i.id, r.q FROM (VALUES
  ('menu_item','bbqbeef','Part 1',1), ('menu_item','bbqbeef','Meat B',1), ('menu_item','bbqbeef','Part 2',1),
  ('menu_item','big','Part 1',1), ('menu_item','big','Meat A',1), ('menu_item','big','Part 2',1),
  ('menu_item','bae','Part 1',1), ('menu_item','bae','Meat A',1), ('menu_item','bae','Part 2',1), ('menu_item','bae','Part 4',1),
  ('menu_item','chix','Part 1',1), ('menu_item','chix','Meat C',1), ('menu_item','chix','Part 2',1),
  ('menu_item','kawan','Part 1',2), ('menu_item','kawan','Part 2',2), ('menu_item','kawan','Part 5',1),
  ('menu_item','monsta','Part 1',2), ('menu_item','monsta','Part 2',2), ('menu_item','monsta','Part 4',1),
  ('addon','egg','Part 3',1), ('addon','sauce','Part 6',0.1)
) AS r(t, p, n, q) JOIN ingredients i ON i.name = r.n;

\i supabase/migrations/20261228000000_ingredient_auto_stock.sql
\i supabase/migrations/20261228000000_ingredient_auto_stock.sql

INSERT INTO meat_stock_map (kind, meat, ingredient_id)
SELECT v.k, v.m, i.id FROM (VALUES
  ('bbq','beef','Meat B'), ('bbq','chicken','Meat C'), ('bbq','lamb','Meat D'),
  ('premium','beef','Meat A'), ('premium','chicken','Meat C'), ('premium','lamb','Meat D')
) AS v(k, m, n) JOIN ingredients i ON i.name = v.n;

CREATE FUNCTION pg_temp.expect(p_ok boolean, p_msg text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF NOT p_ok THEN RAISE EXCEPTION 'FAIL: %', p_msg; END IF; END $$;
-- How much of an ingredient has gone since the start (all began at 100).
CREATE FUNCTION pg_temp.used(p_name text) RETURNS numeric LANGUAGE sql AS $$
  SELECT 100 - stock_quantity FROM public.ingredients WHERE name = p_name $$;
CREATE FUNCTION pg_temp.reset() RETURNS void LANGUAGE sql AS $$
  DELETE FROM public.orders; UPDATE public.ingredients SET stock_quantity = 100; $$;
-- The stock triggers run at commit; this makes them run now.
\set run 'SET CONSTRAINTS ALL IMMEDIATE; SET CONSTRAINTS ALL DEFERRED;'

-- 1. A website order takes the recipe, the add-ons and part units, once.
INSERT INTO orders (id, items) VALUES ('o1',
  '[{"id":"bbqbeef","quantity":2,"selectedAddons":[{"id":"egg"},{"id":"sauce"}],"choices":[{"slot":1,"meat":"beef"}]}]');
:run
SELECT pg_temp.expect(pg_temp.used('Part 1') = 2 AND pg_temp.used('Meat B') = 2 AND pg_temp.used('Part 2') = 2, 'two burgers taken');
SELECT pg_temp.expect(pg_temp.used('Part 3') = 2 AND pg_temp.used('Part 6') = 0.2, 'add-ons taken, part units kept');
UPDATE orders SET status = 'COOKING' WHERE id = 'o1';
UPDATE orders SET status = 'COLLECTED' WHERE id = 'o1';
:run
SELECT pg_temp.expect(pg_temp.used('Part 1') = 2, 'status changes do not take again');

-- 2. A refund after collection gives nothing back.
UPDATE orders SET status = 'CANCELLED', cancel_reason = 'refund' WHERE id = 'o1';
:run
SELECT pg_temp.expect(pg_temp.used('Part 1') = 2, 'refunded food stays used');
UPDATE orders SET status = 'COLLECTED' WHERE id = 'o1';
:run
SELECT pg_temp.expect(pg_temp.used('Part 1') = 2, 'undoing the refund does not take twice');

-- 3. Cancel returns stock; cancel as waste does not (waste row written after the status, as cancel_order does).
SELECT pg_temp.reset();
INSERT INTO orders (id, items) VALUES ('o2', '[{"id":"big","quantity":1}]'), ('o3', '[{"id":"big","quantity":1}]');
:run
UPDATE orders SET status = 'CANCELLED' WHERE id = 'o2';
UPDATE orders SET status = 'CANCELLED' WHERE id = 'o3';
INSERT INTO waste_log VALUES ('o3', 'big', 1);
:run
SELECT pg_temp.expect(pg_temp.used('Meat A') = 1, 'restore gives back, waste does not');
UPDATE orders SET status = 'PENDING' WHERE id = 'o2';
:run
SELECT pg_temp.expect(pg_temp.used('Meat A') = 2, 'un-cancelling takes again');

-- 4. Changing the items (a free reward, a meat swap) adjusts by the difference.
SELECT pg_temp.reset();
INSERT INTO orders (id, items) VALUES ('o4', '[{"id":"bbqbeef","quantity":1,"choices":[{"slot":1,"meat":"beef"}]}]');
:run
UPDATE orders SET items = '[{"id":"bbqbeef","quantity":1,"choices":[{"slot":1,"meat":"lamb"}],"selectedAddons":[{"id":"egg"}]}]' WHERE id = 'o4';
:run
SELECT pg_temp.expect(pg_temp.used('Meat B') = 0 AND pg_temp.used('Meat D') = 1, 'swap moves the meat');
SELECT pg_temp.expect(pg_temp.used('Part 1') = 1 AND pg_temp.used('Part 3') = 1, 'rest unchanged, egg added');

-- 5. Platter with fixed slots counts one patty per slot.
SELECT pg_temp.reset();
INSERT INTO orders (id, items) VALUES ('o5',
  '[{"id":"kawan","quantity":1,"choices":[{"slot":1,"meat":"beef"},{"slot":2,"meat":"chicken"}]}]');
:run
SELECT pg_temp.expect(pg_temp.used('Meat B') = 1 AND pg_temp.used('Meat C') = 1, 'one patty per slot');
SELECT pg_temp.expect(pg_temp.used('Part 1') = 2 AND pg_temp.used('Part 5') = 1, 'platter recipe taken');

-- 6. Platter with picked burgers: their extras and patties, shared parts not doubled.
SELECT pg_temp.reset();
INSERT INTO orders (id, items) VALUES ('o6',
  '[{"id":"monsta","quantity":1,"choices":[{"slot":1,"item_id":"bae","meat":"beef"},{"slot":2,"item_id":"chix","meat":null}]}]');
:run
SELECT pg_temp.expect(pg_temp.used('Part 1') = 2 AND pg_temp.used('Part 2') = 2, 'shared parts counted once');
SELECT pg_temp.expect(pg_temp.used('Part 4') = 2, 'platter strip plus the picked burger extra');
SELECT pg_temp.expect(pg_temp.used('Meat A') = 1 AND pg_temp.used('Meat C') = 1, 'picked patties taken');

-- 7. Counter sale (Loyverse id only), GrabFood correction, and unknown items.
SELECT pg_temp.reset();
INSERT INTO orders (id, channel, status, items) VALUES
  ('l1', 'Loyverse', 'COLLECTED', '[{"name":"BBQ Beef","quantity":3,"loyverse_item_id":"LV-1"}]'),
  ('g1', 'Grab', 'COLLECTED', '[{"id":"big","quantity":2,"selectedAddons":[]},{"id":"egg","quantity":2}]'),
  ('x1', 'web', 'PENDING', '[{"id":"nothing","quantity":1}]');
:run
SELECT pg_temp.expect(pg_temp.used('Part 1') = 5 AND pg_temp.used('Part 3') = 2, 'counter and Grab lines taken');
UPDATE orders SET status = 'CANCELLED', cancel_reason = 'GrabFood entry corrected' WHERE id = 'g1';
:run
SELECT pg_temp.expect(pg_temp.used('Part 1') = 3 AND pg_temp.used('Part 3') = 0, 'corrected Grab entry gives back');

-- 8. Bad data never blocks the order.
INSERT INTO orders (id, items) VALUES ('bad', '[{"id":"big","quantity":"two"}]');
:run
SELECT pg_temp.expect(EXISTS (SELECT 1 FROM orders WHERE id = 'bad'), 'order still saved');

ROLLBACK;
