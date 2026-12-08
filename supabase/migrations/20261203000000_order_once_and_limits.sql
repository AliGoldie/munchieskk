-- Placing an order: safe to repeat, and not spammable.
--
--   1. place_order_once(): the app sends one random key per checkout. If the same key
--      arrives again (a retry after a lost answer, a double tap, two tabs) the order
--      that already exists is returned and nothing is created or deducted twice.
--      Two calls with the same key arriving together wait for each other.
--   2. Limits per customer: at most 5 orders in progress (PENDING, COOKING or READY),
--      and at most 8 orders placed in any 10 minutes (cancelled ones count), so one
--      account cannot flood the kitchen alarm or drain stock.
--
-- place_order() itself is unchanged; this wraps it. Safe to run twice.

ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS client_request_id text;

CREATE UNIQUE INDEX IF NOT EXISTS orders_client_request_uniq
  ON public.orders (user_id, client_request_id)
  WHERE client_request_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.place_order_once(
  p_request_key text,
  deductions jsonb,
  payload jsonb,
  p_promo_code text DEFAULT NULL,
  p_user_id text DEFAULT NULL,
  addon_deductions jsonb DEFAULT '[]'::jsonb,
  p_notes text DEFAULT NULL
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  c_max_active constant integer := 5;
  c_max_recent constant integer := 8;
  v_uid uuid := auth.uid();
  v_key text;
  v_existing text;
  v_active integer;
  v_recent integer;
  v_id text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Please log in to place an order.';
  END IF;

  v_key := left(btrim(COALESCE(p_request_key, '')), 80);

  IF v_key <> '' THEN
    -- Calls with the same key queue up here, so the second one sees the first one's order.
    PERFORM pg_advisory_xact_lock(hashtextextended(v_uid::text || ':' || v_key, 0));
    SELECT id INTO v_existing
    FROM public.orders
    WHERE user_id = v_uid AND client_request_id = v_key
    LIMIT 1;
    IF v_existing IS NOT NULL THEN
      RETURN v_existing;
    END IF;
  END IF;

  SELECT count(*) INTO v_active
  FROM public.orders
  WHERE user_id = v_uid AND status IN ('PENDING', 'COOKING', 'READY');
  IF v_active >= c_max_active THEN
    RAISE EXCEPTION 'ORDER_LIMIT: You already have % orders in progress. Please wait for the kitchen to finish some of them.', c_max_active;
  END IF;

  SELECT count(*) INTO v_recent
  FROM public.orders
  WHERE user_id = v_uid AND created_at > now() - interval '10 minutes';
  IF v_recent >= c_max_recent THEN
    RAISE EXCEPTION 'ORDER_LIMIT: Too many orders in a short time. Please wait a few minutes and try again.';
  END IF;

  v_id := public.place_order(deductions, payload, p_promo_code, p_user_id, addon_deductions, p_notes);

  IF v_key <> '' AND v_id IS NOT NULL THEN
    UPDATE public.orders SET client_request_id = v_key WHERE id = v_id;
  END IF;

  RETURN v_id;
END;
$$;

REVOKE ALL ON FUNCTION public.place_order_once(text, jsonb, jsonb, text, text, jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.place_order_once(text, jsonb, jsonb, text, text, jsonb, text) TO authenticated;
