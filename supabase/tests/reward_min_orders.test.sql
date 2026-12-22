-- Regression test for 20261211000000_finance_reply_rules.sql (minimum order per reward).
-- Run via `npm run test:db`. One transaction, rolled back.
BEGIN;

CREATE TABLE loyalty_prizes (id serial PRIMARY KEY, name text, min_order_cents integer, points_cost integer);
INSERT INTO loyalty_prizes (name, min_order_cents, points_cost) VALUES
  ('Free Cheese', 2000, 50), ('Free Egg', 2000, 60), ('FREE FRIES', 2000, 100), ('Ice BB', 2000, 350),
  ('Free Mushy2', 2000, 800), ('Free Kawan MONSTA', 3000, 3000),
  ('Regular perk: free Cheese', 2000, 0), ('Ultimate perk: yearly free platter', 3000, 0);

\i supabase/migrations/20261211000000_finance_reply_rules.sql
\i supabase/migrations/20261211000000_finance_reply_rules.sql

CREATE FUNCTION pg_temp.expect(p_ok boolean, p_msg text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF NOT p_ok THEN RAISE EXCEPTION 'FAIL: %', p_msg; END IF; END $$;

SELECT pg_temp.expect((SELECT bool_and(min_order_cents = 1200) FROM loyalty_prizes WHERE name IN ('Free Cheese','Free Egg','FREE FRIES')), 'cheese, egg and fries need RM12');
SELECT pg_temp.expect((SELECT min_order_cents FROM loyalty_prizes WHERE name = 'Ice BB') = 1500, 'Ice BB needs RM15');
SELECT pg_temp.expect((SELECT min_order_cents FROM loyalty_prizes WHERE name = 'Free Mushy2') = 2000, 'Mushy2 stays RM20');
SELECT pg_temp.expect((SELECT min_order_cents FROM loyalty_prizes WHERE name = 'Free Kawan MONSTA') = 3000, 'the platter stays RM30');
SELECT pg_temp.expect((SELECT min_order_cents FROM loyalty_prizes WHERE name = 'Regular perk: free Cheese') = 2000, 'perks are not touched');
SELECT pg_temp.expect((SELECT points_cost FROM loyalty_prizes WHERE name = 'FREE FRIES') = 100, 'point prices unchanged');

ROLLBACK;
