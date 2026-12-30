-- Regression test for 20261230000000_loyverse_stock_once.sql.
-- Run via `npm run test:db`. One transaction, rolled back.
BEGIN;

DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
END $$;

CREATE TABLE orders (id text PRIMARY KEY, stock_decremented boolean DEFAULT false);
CREATE TABLE menu_items (id text PRIMARY KEY, stock_quantity integer, in_stock boolean);

\i supabase/migrations/20261230000000_loyverse_stock_once.sql
\i supabase/migrations/20261230000000_loyverse_stock_once.sql

CREATE FUNCTION pg_temp.expect(p_ok boolean, p_msg text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF p_ok IS NOT TRUE THEN RAISE EXCEPTION 'FAIL: %', p_msg; END IF; END $$;

INSERT INTO menu_items VALUES ('a', 10, true), ('b', 1, true), ('c', NULL, true);
INSERT INTO orders VALUES ('O1'), ('O2');

-- Two lines of the same item add up; a short item stops at 0; untracked stays.
SELECT apply_loyverse_stock('O1', '[{"item_id":"a","quantity":2},{"item_id":"a","quantity":1},
  {"item_id":"b","quantity":3},{"item_id":"c","quantity":1},{"item_id":"gone","quantity":1}]') AS first \gset
SELECT pg_temp.expect(:'first'::jsonb->>'status' = 'APPLIED', 'applied');
SELECT pg_temp.expect(jsonb_array_length(:'first'::jsonb->'short') = 1, 'the short item is reported');
SELECT pg_temp.expect((SELECT stock_quantity = 7 AND in_stock FROM menu_items WHERE id = 'a'), 'a: 10 - 3');
SELECT pg_temp.expect((SELECT stock_quantity = 0 AND NOT in_stock FROM menu_items WHERE id = 'b'), 'b stops at 0, sold out');
SELECT pg_temp.expect((SELECT stock_quantity IS NULL AND in_stock FROM menu_items WHERE id = 'c'), 'untracked item untouched');
SELECT pg_temp.expect((SELECT stock_decremented FROM orders WHERE id = 'O1'), 'order marked done');

-- A resent receipt takes nothing more.
SELECT apply_loyverse_stock('O1', '[{"item_id":"a","quantity":3}]');
SELECT pg_temp.expect((SELECT stock_quantity = 7 FROM menu_items WHERE id = 'a'), 'not deducted twice');

-- If it fails part way, nothing is taken, so the resend starts clean.
DO $$ BEGIN
  BEGIN
    PERFORM public.apply_loyverse_stock('O2', '[{"item_id":"a","quantity":1},{"item_id":"b","quantity":"x"}]');
    RAISE EXCEPTION 'FAIL: bad line accepted';
  EXCEPTION WHEN invalid_text_representation THEN NULL; END;
END $$;
SELECT pg_temp.expect((SELECT stock_quantity = 7 FROM menu_items WHERE id = 'a'), 'failed call changed nothing');
SELECT pg_temp.expect((SELECT NOT stock_decremented FROM orders WHERE id = 'O2'), 'failed call not marked done');

SET LOCAL ROLE authenticated;
DO $$ BEGIN
  BEGIN PERFORM public.apply_loyverse_stock('O2', '[]'); RAISE EXCEPTION 'FAIL: browser can call it';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;

ROLLBACK;
