-- Regression test for 20261204000000_promo_and_maintenance_lockdown.sql.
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

CREATE TABLE promo_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  name text,
  type text DEFAULT 'percent_off' NOT NULL,
  value integer NOT NULL DEFAULT 0,
  applies_to_item_id text,
  min_spend integer,
  free_item_id text,
  usage_count integer NOT NULL DEFAULT 0,
  max_total_uses integer,
  max_uses_per_user integer,
  active boolean DEFAULT true,
  starts_at timestamptz,
  ends_at timestamptz,
  stackable_with_item_promos boolean DEFAULT false,
  created_at timestamptz DEFAULT now()
);
CREATE TABLE promo_redemptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  promo_code_id uuid, order_id text, user_id uuid, discount_amount integer,
  redeemed_at timestamptz DEFAULT now()
);
CREATE TABLE menu_items (id text PRIMARY KEY, name text);
CREATE TABLE loyalty_prizes (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), points_cost integer, new_points_cost integer, new_cost_from date);

\i supabase/migrations/20260903000000_enforce_promo_min_spend.sql

-- apply_due_reward_prices() exactly as shipped, so its permissions can be checked.
\i supabase/migrations/20261029000002_scheduled_reward_price.sql

\i supabase/migrations/20261204000000_promo_and_maintenance_lockdown.sql
\i supabase/migrations/20261204000000_promo_and_maintenance_lockdown.sql

CREATE FUNCTION pg_temp.expect(p_ok boolean, p_msg text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF NOT p_ok THEN RAISE EXCEPTION 'FAIL: %', p_msg; END IF; END $$;

INSERT INTO promo_codes (code, type, value, min_spend, active) VALUES
  ('SAVE10', 'percent_off', 10, NULL, true),
  ('OLDCODE', 'percent_off', 10, NULL, false);

-- 1. The raw check is closed to the browser, the safe one is open to logged-in users only.
SELECT pg_temp.expect(NOT has_function_privilege('anon', 'public.validate_and_apply_promo(text,integer,uuid,jsonb)', 'EXECUTE'), 'anon cannot call the raw promo check');
SELECT pg_temp.expect(NOT has_function_privilege('authenticated', 'public.validate_and_apply_promo(text,integer,uuid,jsonb)', 'EXECUTE'), 'signed-in users cannot call the raw promo check');
SELECT pg_temp.expect(NOT has_function_privilege('anon', 'public.check_promo_code(text,integer,jsonb)', 'EXECUTE'), 'anon cannot use check_promo_code');
SELECT pg_temp.expect(has_function_privilege('authenticated', 'public.check_promo_code(text,integer,jsonb)', 'EXECUTE'), 'signed-in users can use check_promo_code');
SELECT pg_temp.expect(NOT has_table_privilege('authenticated', 'public.promo_attempts', 'SELECT'), 'the tries log is not readable from the browser');

-- 2. Not logged in: asked to log in, nothing is checked.
SELECT set_config('request.jwt.claim.sub', '', true);
SELECT pg_temp.expect((public.check_promo_code('SAVE10', 5000, '[]')->>'valid')::boolean = false, 'no login, no promo');
SELECT pg_temp.expect(public.check_promo_code('SAVE10', 5000, '[]')->>'message' LIKE '%log in%', 'asks the guest to log in');

-- 3. A good code works and is not counted as a wrong try.
SELECT set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', true);
SELECT pg_temp.expect((public.check_promo_code('SAVE10', 5000, '[]')->>'valid')::boolean = true, 'a good code is accepted');
SELECT pg_temp.expect((public.check_promo_code('SAVE10', 5000, '[]')->>'discount_cents')::integer = 500, 'discount is worked out');
SELECT pg_temp.expect((SELECT count(*) FROM promo_attempts) = 0, 'good codes are not logged as wrong tries');

-- 4. Eight wrong tries, then even a good code waits.
DO $$ BEGIN
  FOR i IN 1..8 LOOP PERFORM public.check_promo_code('GUESS' || i, 5000, '[]'); END LOOP;
END $$;
SELECT pg_temp.expect((SELECT count(*) FROM promo_attempts) = 8, 'eight wrong tries are logged');
SELECT pg_temp.expect(public.check_promo_code('SAVE10', 5000, '[]')->>'message' LIKE 'Too many tries%', 'the ninth try is paused');
SELECT pg_temp.expect((SELECT count(*) FROM promo_attempts) = 8, 'a paused try is not logged again');

-- 5. Someone else is not affected.
SELECT set_config('request.jwt.claim.sub', '22222222-2222-2222-2222-222222222222', true);
SELECT pg_temp.expect((public.check_promo_code('SAVE10', 5000, '[]')->>'valid')::boolean = true, 'the pause is per customer');

-- 6. The pause lifts after the window.
UPDATE promo_attempts SET attempted_at = now() - interval '11 minutes' WHERE user_id = '11111111-1111-1111-1111-111111111111';
SELECT set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', true);
SELECT pg_temp.expect((public.check_promo_code('SAVE10', 5000, '[]')->>'valid')::boolean = true, 'works again after the window');

-- 7. Scheduled reward prices: locked once the schedule exists (only when pg_cron is there).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    IF has_function_privilege('anon', 'public.apply_due_reward_prices()', 'EXECUTE')
       OR has_function_privilege('authenticated', 'public.apply_due_reward_prices()', 'EXECUTE') THEN
      RAISE EXCEPTION 'FAIL: apply_due_reward_prices must not be callable from the browser';
    END IF;
  ELSE
    IF NOT has_function_privilege('anon', 'public.apply_due_reward_prices()', 'EXECUTE') THEN
      RAISE EXCEPTION 'FAIL: without pg_cron the function must stay callable so prices still switch';
    END IF;
  END IF;
END $$;

ROLLBACK;
