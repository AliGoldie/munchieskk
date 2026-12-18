-- Regression test for 20261203000000_order_once_and_limits.sql.
-- Run via `npm run test:db`. One transaction, rolled back.
BEGIN;

DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
END $$;

CREATE SCHEMA IF NOT EXISTS auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid;
$$;

CREATE TABLE orders (id text PRIMARY KEY, user_id uuid, status text NOT NULL DEFAULT 'PENDING', total integer DEFAULT 0, created_at timestamptz DEFAULT now());
-- A stand-in for the real place_order(): it just makes an order for the caller.
CREATE SEQUENCE order_seq;
CREATE FUNCTION public.place_order(deductions jsonb, payload jsonb, p_promo_code text DEFAULT NULL, p_user_id text DEFAULT NULL,
  addon_deductions jsonb DEFAULT '[]'::jsonb, p_notes text DEFAULT NULL) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v text := 'MP-' || nextval('order_seq');
BEGIN INSERT INTO orders (id, user_id, total) VALUES (v, auth.uid(), 100); RETURN v; END $$;

\i supabase/migrations/20261203000000_order_once_and_limits.sql
\i supabase/migrations/20261203000000_order_once_and_limits.sql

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

SELECT set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', true);

-- 1. The same key twice: one order, the same id, nothing created the second time.
SELECT public.place_order_once('key-A', '[]', '{}') AS first_id \gset
SELECT public.place_order_once('key-A', '[]', '{}') AS second_id \gset
SELECT pg_temp.expect(:'first_id' = :'second_id', 'a repeat of the same key returns the same order');
SELECT pg_temp.expect((SELECT count(*) FROM orders WHERE user_id = '11111111-1111-1111-1111-111111111111') = 1, 'only one order exists');
SELECT pg_temp.expect((SELECT client_request_id FROM orders WHERE id = :'first_id') = 'key-A', 'the key is saved on the order');

-- 2. A different key is a different order.
SELECT public.place_order_once('key-B', '[]', '{}') AS third_id \gset
SELECT pg_temp.expect(:'third_id' <> :'first_id', 'a new key makes a new order');

-- 3. The same key from another customer is a separate order.
SELECT set_config('request.jwt.claim.sub', '22222222-2222-2222-2222-222222222222', true);
SELECT public.place_order_once('key-A', '[]', '{}') AS other_id \gset
SELECT pg_temp.expect(:'other_id' <> :'first_id', 'keys are per customer');
SELECT set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', true);

-- 4. No key: behaves as before (every call makes an order), within the limits.
SELECT public.place_order_once(NULL, '[]', '{}');
SELECT pg_temp.expect((SELECT count(*) FROM orders WHERE user_id = '11111111-1111-1111-1111-111111111111') = 3, 'no key means no de-duplication');

-- 5. At most 5 orders in progress per customer.
SELECT public.place_order_once('k4', '[]', '{}');
SELECT public.place_order_once('k5', '[]', '{}');
SELECT pg_temp.expect_error($q$SELECT public.place_order_once('k6', '[]', '{}')$q$, 'ORDER_LIMIT');
-- ...but a repeat of an existing key is still answered, not refused.
SELECT pg_temp.expect(public.place_order_once('k5', '[]', '{}') IS NOT NULL, 'a repeat is answered even at the limit');

-- 6. Finished orders free the slots; the 10-minute cap (8) still counts cancelled ones.
UPDATE orders SET status = 'COLLECTED' WHERE user_id = '11111111-1111-1111-1111-111111111111';
SELECT public.place_order_once('k7', '[]', '{}');
SELECT public.place_order_once('k8', '[]', '{}');
SELECT public.place_order_once('k9', '[]', '{}');
SELECT pg_temp.expect_error($q$SELECT public.place_order_once('k10', '[]', '{}')$q$, 'Too many orders');

-- 7. Not logged in: refused. Visitors cannot call it.
SELECT set_config('request.jwt.claim.sub', '', true);
SELECT pg_temp.expect_error($q$SELECT public.place_order_once('x', '[]', '{}')$q$, 'Please log in');
SET LOCAL ROLE anon;
DO $$ BEGIN
  BEGIN PERFORM public.place_order_once('x', '[]', '{}'); RAISE EXCEPTION 'FAIL: anon can call place_order_once';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;

ROLLBACK;
