-- Security hardening, December 2026 (found by the Supabase security check).
--
-- 1. Promo codes could be tried by anyone, as often as they liked, and the
--    answers told a guesser which codes exist ("inactive", "expired"). Now:
--      * the customer's page calls check_promo_code(), which needs a login;
--      * too many wrong tries in a short time pauses that customer;
--      * the old validate_and_apply_promo() can no longer be called from the
--        browser. place_order() still uses it from inside the database.
-- 2. apply_due_reward_prices() was callable by anyone. It now runs on a
--    schedule (every 5 minutes, same method as the arcade schedule) and the
--    browser can no longer call it.
--
-- Safe to run more than once. Run this BEFORE the matching app change goes live.

-- ---------------------------------------------------------------- promo tries
CREATE TABLE IF NOT EXISTS public.promo_attempts (
  id bigserial PRIMARY KEY,
  user_id uuid NOT NULL,
  attempted_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.promo_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.promo_attempts FROM PUBLIC, anon, authenticated;
CREATE INDEX IF NOT EXISTS promo_attempts_user_time_idx
  ON public.promo_attempts (user_id, attempted_at DESC);

CREATE OR REPLACE FUNCTION public.check_promo_code(p_code text, p_order_total integer, p_cart_items jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_fails integer;
  v_result jsonb;
  c_max_fails constant integer := 8;              -- wrong tries allowed...
  c_window constant interval := interval '10 minutes';  -- ...in this time
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('valid', false, 'message', 'Please log in to use a promo code.');
  END IF;

  SELECT count(*) INTO v_fails
    FROM public.promo_attempts
   WHERE user_id = v_uid AND attempted_at > now() - c_window;
  IF v_fails >= c_max_fails THEN
    RETURN jsonb_build_object('valid', false, 'message', 'Too many tries. Please wait a few minutes and try again.');
  END IF;

  v_result := public.validate_and_apply_promo(
    left(coalesce(p_code, ''), 64),
    coalesce(p_order_total, 0),
    v_uid,
    coalesce(p_cart_items, '[]'::jsonb)
  );

  IF NOT coalesce((v_result->>'valid')::boolean, false) THEN
    DELETE FROM public.promo_attempts WHERE user_id = v_uid AND attempted_at < now() - interval '1 day';
    INSERT INTO public.promo_attempts (user_id) VALUES (v_uid);
  END IF;

  RETURN v_result;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.check_promo_code(text, integer, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.check_promo_code(text, integer, jsonb) TO authenticated;

-- The browser no longer talks to the raw check; place_order() (which runs with
-- the database owner's rights) still does.
REVOKE EXECUTE ON FUNCTION public.validate_and_apply_promo(text, integer, uuid, jsonb) FROM PUBLIC, anon, authenticated;

-- ------------------------------------------------- scheduled reward prices
-- Runs every 5 minutes. The browser no longer calls it. If pg_cron is not
-- available the function stays callable, so prices still switch.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'pg_cron') THEN
    CREATE EXTENSION IF NOT EXISTS pg_cron;
    PERFORM cron.schedule('reward-prices-apply', '*/5 * * * *', 'SELECT public.apply_due_reward_prices()');
    REVOKE EXECUTE ON FUNCTION public.apply_due_reward_prices() FROM PUBLIC, anon, authenticated;
  END IF;
END
$$;
