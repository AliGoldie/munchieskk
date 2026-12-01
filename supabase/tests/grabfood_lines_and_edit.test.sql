-- Regression test for 20261201000000_grabfood_lines_and_edit.sql.
-- Run via `npm run test:db`. One transaction, rolled back.
BEGIN;

DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
END $$;

CREATE TABLE orders (
  id text PRIMARY KEY, channel text DEFAULT 'web', status text NOT NULL DEFAULT 'PENDING', total integer NOT NULL DEFAULT 0,
  items jsonb, payment_method text, customer_name text, customer_phone text, notes text,
  created_at timestamptz DEFAULT now(), cancel_reason text, cancel_note text
);
CREATE TABLE menu_items (id text PRIMARY KEY, stock_quantity integer, in_stock boolean DEFAULT true);
CREATE TABLE addons (id text PRIMARY KEY, stock_quantity integer, in_stock boolean DEFAULT true);
CREATE TABLE addon_deduction_log (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY, order_id text, addon_id text, quantity integer,
  stock_before integer, stock_after integer, logged_at timestamptz DEFAULT now()
);
-- Admin switch for the test: set test.is_admin to 'off' to act as a non-admin.
CREATE FUNCTION public.is_admin() RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT COALESCE(current_setting('test.is_admin', true), 'on') = 'on';
$$;

INSERT INTO menu_items VALUES ('b1', 20, true), ('b2', 20, true);
INSERT INTO addons VALUES ('a1', 30, true), ('a2', 30, true);

\i supabase/migrations/20260919180000_grabfood_daily_entry_addons.sql
\i supabase/migrations/20260920120000_grabfood_require_unique_order_ref.sql
\i supabase/migrations/20261201000000_grabfood_lines_and_edit.sql
\i supabase/migrations/20261201000000_grabfood_lines_and_edit.sql

CREATE FUNCTION pg_temp.expect(p_ok boolean, p_msg text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF NOT p_ok THEN RAISE EXCEPTION 'FAIL: %', p_msg; END IF; END $$;
CREATE FUNCTION pg_temp.expect_error(p_sql text, p_expected text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN EXECUTE p_sql;
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%' || p_expected || '%' THEN RAISE EXCEPTION 'FAIL: expected "%" got "%"', p_expected, SQLERRM; END IF;
    RETURN;
  END;
  RAISE EXCEPTION 'FAIL: expected error "%" but the call succeeded', p_expected;
END $$;

-- 1. Lines with their own add-ons: the order stores the lines only (no duplicate add-on lines);
--    burger stock comes off by line quantity, add-on stock by the totals.
SELECT public.log_grabfood_daily_entry(
  DATE '2026-12-01',
  '[{"id":"b1","name":"BBQ Beef","quantity":2,"selectedAddons":[{"id":"a1","name":"Cheese"},{"id":"a1","name":"Cheese"}]},
    {"id":"b2","name":"Big-G","quantity":1,"selectedAddons":[]}]'::jsonb,
  4200,
  '[{"id":"a1","name":"Cheese","quantity":4}]'::jsonb,
  'gf-2484') AS r \gset
SELECT pg_temp.expect((SELECT jsonb_array_length(items) FROM orders WHERE notes = 'GF-2484') = 2, 'order stores only the 2 burger lines');
SELECT pg_temp.expect((SELECT jsonb_array_length(items->0->'selectedAddons') FROM orders WHERE notes = 'GF-2484') = 2, 'the burger line keeps its add-ons');
SELECT pg_temp.expect((SELECT stock_quantity FROM menu_items WHERE id = 'b1') = 18, 'BBQ Beef stock 20 -> 18');
SELECT pg_temp.expect((SELECT stock_quantity FROM menu_items WHERE id = 'b2') = 19, 'Big-G stock 20 -> 19');
SELECT pg_temp.expect((SELECT stock_quantity FROM addons WHERE id = 'a1') = 26, 'Cheese stock 30 -> 26');
SELECT pg_temp.expect((SELECT total FROM orders WHERE notes = 'GF-2484') = 4200, 'net payout stored as the order total');

-- 2. An old-style entry (no selectedAddons) is stored as before: items plus add-on lines.
SELECT public.log_grabfood_daily_entry(
  DATE '2026-12-01', '[{"id":"b2","name":"Big-G","quantity":1}]'::jsonb, 1500,
  '[{"id":"a2","name":"Egg","quantity":1}]'::jsonb, 'GF-3000');
SELECT pg_temp.expect((SELECT jsonb_array_length(items) FROM orders WHERE notes = 'GF-3000') = 2, 'old-style entry keeps item + add-on lines');

-- 3. Edit: the old entry is voided, stock is restored then taken again, same Grab number.
SELECT id AS old_id FROM orders WHERE notes = 'GF-2484' AND status <> 'CANCELLED' \gset
SELECT public.edit_grabfood_entry(
  :'old_id', DATE '2026-12-01',
  '[{"id":"b1","name":"BBQ Beef","quantity":1,"selectedAddons":[{"id":"a1","name":"Cheese"}]}]'::jsonb,
  2000, '[{"id":"a1","name":"Cheese","quantity":1}]'::jsonb, 'GF-2484');
SELECT pg_temp.expect((SELECT status FROM orders WHERE id = :'old_id') = 'CANCELLED', 'old entry voided');
SELECT pg_temp.expect((SELECT count(*) FROM orders WHERE notes = 'GF-2484' AND status <> 'CANCELLED') = 1, 'exactly one live entry for the number');
SELECT pg_temp.expect((SELECT total FROM orders WHERE notes = 'GF-2484' AND status <> 'CANCELLED') = 2000, 'new total stored');
SELECT pg_temp.expect((SELECT stock_quantity FROM menu_items WHERE id = 'b1') = 19, 'BBQ Beef stock: 18 +2 back -1 = 19');
SELECT pg_temp.expect((SELECT stock_quantity FROM menu_items WHERE id = 'b2') = 19, 'Big-G stock: 20 -1 (GF-2484) -1 (GF-3000) +1 back from the edited entry = 19');
SELECT pg_temp.expect((SELECT stock_quantity FROM addons WHERE id = 'a1') = 29, 'Cheese stock: 26 +4 back -1 = 29');

-- 4. A failed edit changes nothing: GF-3000 cannot be renamed to the number GF-2484 (live entry).
SELECT id AS other_id FROM orders WHERE notes = 'GF-3000' \gset
SELECT pg_temp.expect_error(
  format($f$SELECT public.edit_grabfood_entry(%L, DATE '2026-12-01', '[{"id":"b2","name":"Big-G","quantity":1}]'::jsonb, 1500, '[]'::jsonb, 'GF-2484')$f$, :'other_id'),
  'already logged');
SELECT pg_temp.expect((SELECT status FROM orders WHERE id = :'other_id') = 'COLLECTED', 'the old entry is still live after a refused edit');
SELECT pg_temp.expect((SELECT stock_quantity FROM menu_items WHERE id = 'b2') = 19, 'stock unchanged after a refused edit');

-- 5. Only an admin may edit.
SET LOCAL test.is_admin = 'off';
SELECT pg_temp.expect_error(
  format($f$SELECT public.edit_grabfood_entry(%L, DATE '2026-12-01', '[]'::jsonb, 100, '[]'::jsonb, 'GF-9')$f$, :'other_id'),
  'Admin access required');
SET LOCAL test.is_admin = 'on';

ROLLBACK;
