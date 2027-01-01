-- Regression test for 20270101000000_perk_min_orders.sql (minimum order per rank perk).
-- Run via `npm run test:db`. One transaction, rolled back.
BEGIN;

CREATE TABLE loyalty_prizes (id serial PRIMARY KEY, name text, min_order_cents integer, perk_rank_order integer, perk_period text);
INSERT INTO loyalty_prizes (name, min_order_cents, perk_rank_order, perk_period) VALUES
  ('once', 2000, 2, 'once'), ('birthday', 2000, 3, 'birthday'), ('month', 2000, 4, 'month'), ('year', 3000, 5, 'year'),
  ('coin reward', 1200, NULL, NULL);

\i supabase/migrations/20270101000000_perk_min_orders.sql
\i supabase/migrations/20270101000000_perk_min_orders.sql

CREATE FUNCTION pg_temp.expect(p_ok boolean, p_msg text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF NOT p_ok THEN RAISE EXCEPTION 'FAIL: %', p_msg; END IF; END $$;

SELECT pg_temp.expect((SELECT bool_and(min_order_cents = 1000) FROM loyalty_prizes WHERE name IN ('once','birthday','month')), 'tier perks need RM10');
SELECT pg_temp.expect((SELECT min_order_cents FROM loyalty_prizes WHERE name = 'year') = 1500, 'the yearly platter needs RM15');
SELECT pg_temp.expect((SELECT min_order_cents FROM loyalty_prizes WHERE name = 'coin reward') = 1200, 'coin rewards are not touched');

ROLLBACK;
