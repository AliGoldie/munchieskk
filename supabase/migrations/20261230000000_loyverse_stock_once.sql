-- Loyverse sale: take menu stock exactly once.
--
-- Before, the webhook deducted one line at a time. If one line failed, a resent
-- receipt deducted the successful lines again. Now all lines and the
-- "stock done" mark are saved together, or not at all.
--
-- * The sale has already happened at the till, so selling more than the site
--   thinks it has sets stock to 0 (sold out) instead of failing.
-- * Items with no stock count (NULL) are left alone.
-- * Safe to run twice.

CREATE OR REPLACE FUNCTION public.apply_loyverse_stock(p_order_id text, p_lines jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_done boolean;
  v_stock integer;
  v_short jsonb := '[]'::jsonb;
  r record;
BEGIN
  -- The lock makes two deliveries of the same receipt wait for each other.
  SELECT stock_decremented INTO v_done FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'NO_ORDER', 'short', v_short);
  END IF;
  IF v_done THEN
    RETURN jsonb_build_object('status', 'ALREADY', 'short', v_short);
  END IF;

  -- Always in item order, so two receipts cannot deadlock.
  FOR r IN
    SELECT l.item_id, round(sum(l.quantity))::integer AS qty
    FROM jsonb_to_recordset(COALESCE(p_lines, '[]'::jsonb)) AS l(item_id text, quantity numeric)
    GROUP BY l.item_id
    ORDER BY l.item_id
  LOOP
    CONTINUE WHEN r.qty IS NULL OR r.qty <= 0;
    SELECT stock_quantity INTO v_stock FROM public.menu_items WHERE id = r.item_id FOR UPDATE;
    CONTINUE WHEN v_stock IS NULL;
    IF v_stock < r.qty THEN
      v_short := v_short || jsonb_build_object('item_id', r.item_id, 'sold', r.qty, 'had', v_stock);
    END IF;
    UPDATE public.menu_items
    SET stock_quantity = GREATEST(v_stock - r.qty, 0), in_stock = v_stock > r.qty
    WHERE id = r.item_id;
  END LOOP;

  UPDATE public.orders SET stock_decremented = true WHERE id = p_order_id;
  RETURN jsonb_build_object('status', 'APPLIED', 'short', v_short);
END;
$$;

REVOKE ALL ON FUNCTION public.apply_loyverse_stock(text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_loyverse_stock(text, jsonb) TO service_role;
