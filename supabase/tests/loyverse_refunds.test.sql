-- Regression test for 20261229000000_loyverse_refunds.sql.
-- Run via `npm run test:db`. One transaction, rolled back.
BEGIN;

DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
END $$;

CREATE TABLE orders (id serial PRIMARY KEY, external_id text UNIQUE, channel text, status text, total integer,
  refund_amount integer, refund_reason text, refunded_at timestamptz);

\i supabase/migrations/20261229000000_loyverse_refunds.sql
\i supabase/migrations/20261229000000_loyverse_refunds.sql

CREATE FUNCTION pg_temp.expect(p_sale text, p_status text, p_refund integer, p_msg text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE o record;
BEGIN
  SELECT * INTO o FROM orders WHERE external_id = p_sale;
  IF o.status IS DISTINCT FROM p_status OR o.refund_amount IS DISTINCT FROM p_refund
     OR (o.refunded_at IS NULL) <> (p_refund IS NULL) THEN
    RAISE EXCEPTION 'FAIL: % (got status %, refund %)', p_msg, o.status, o.refund_amount;
  END IF;
END $$;

INSERT INTO orders (external_id, channel, status, total)
SELECT s, 'Loyverse', 'COLLECTED', 2000 FROM unnest(ARRAY['S1','S2','S3','S5','S6']) AS s;

-- Part refunds add up; a repeat changes nothing; refunding the rest voids.
SELECT record_loyverse_refund('R1', 'S1', 500, now(), false);
SELECT pg_temp.expect('S1', 'COLLECTED', 500, 'part refund');
SELECT record_loyverse_refund('R1', 'S1', 500, now(), false);
SELECT pg_temp.expect('S1', 'COLLECTED', 500, 'a repeated delivery is not counted twice');
SELECT record_loyverse_refund('R2', 'S1', 1500, now(), false);
SELECT pg_temp.expect('S1', 'CANCELLED', 2000, 'fully refunded in two parts');

-- A cancelled refund receipt is taken back, and an older copy cannot revive it.
SELECT record_loyverse_refund('R2', 'S1', 1500, now(), true);
SELECT pg_temp.expect('S1', 'COLLECTED', 500, 'cancelled refund is removed');
SELECT record_loyverse_refund('R2', 'S1', 1500, now(), false);
SELECT pg_temp.expect('S1', 'COLLECTED', 500, 'late old copy stays cancelled');
SELECT record_loyverse_refund('R1', 'S1', 500, now(), true);
SELECT pg_temp.expect('S1', 'COLLECTED', NULL, 'no refunds left');

-- The sale itself is cancelled.
SELECT record_loyverse_refund('S2', 'S2', NULL, now(), false);
SELECT pg_temp.expect('S2', 'CANCELLED', 2000, 'cancelled sale is voided');

-- Staff already voided it in Admin: nothing is added or reopened.
UPDATE orders SET status = 'CANCELLED', refund_amount = 2000, refund_reason = 'Goodwill', refunded_at = now() WHERE external_id = 'S3';
SELECT record_loyverse_refund('R3', 'S3', 500, now(), false);
SELECT pg_temp.expect('S3', 'CANCELLED', 2000, 'Admin void is kept');
SELECT record_loyverse_refund('R3', 'S3', 500, now(), true);
SELECT pg_temp.expect('S3', 'CANCELLED', 2000, 'Admin void is kept after the Loyverse refund is cancelled');

-- Refund before its sale: stored, then applied when the sale is recorded.
DO $$ BEGIN
  IF record_loyverse_refund('R4', 'S4', 2000, now(), false) <> 'NO_SALE' THEN RAISE EXCEPTION 'FAIL: NO_SALE'; END IF;
  IF EXISTS (SELECT 1 FROM orders WHERE external_id = 'S4') THEN RAISE EXCEPTION 'FAIL: a refund created an order'; END IF;
END $$;
INSERT INTO orders (external_id, channel, status, total) VALUES ('S4', 'Loyverse', 'COLLECTED', 2000);
SELECT apply_loyverse_refunds('S4');
SELECT pg_temp.expect('S4', 'CANCELLED', 2000, 'early refund applied');

-- A sale with no refunds is left alone.
SELECT apply_loyverse_refunds('S5');
SELECT pg_temp.expect('S5', 'COLLECTED', NULL, 'untouched sale');

-- Browsers cannot call these or read the table.
SET LOCAL ROLE authenticated;
DO $$ BEGIN
  BEGIN PERFORM public.record_loyverse_refund('X', 'S6', 1, now(), false); RAISE EXCEPTION 'FAIL: browser can refund';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM 1 FROM public.loyverse_refunds; RAISE EXCEPTION 'FAIL: browser can read refunds';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;

ROLLBACK;
