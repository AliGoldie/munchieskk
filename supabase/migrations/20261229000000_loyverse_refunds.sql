-- Loyverse refunds and cancelled receipts.
--
-- Loyverse sends a refund as its own receipt, pointing at the sale it refunds.
-- It must not become a sale. Instead the original order is marked the same way
-- as a refund made in Admin > Order history (refund_amount, refund_reason,
-- refunded_at; CANCELLED when the whole amount is refunded).
--
-- * Each refund receipt is stored once, so a repeated delivery changes nothing.
-- * The order is worked out from all its refunds, so several part refunds add
--   up, and a refund that arrives before its sale is applied when the sale does.
-- * Safe to run twice.

ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS loyverse_refund_cents integer NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS public.loyverse_refunds (
  receipt_number text PRIMARY KEY,      -- the refund receipt, or the sale itself when the sale was cancelled
  sale_receipt_number text NOT NULL,
  amount_cents integer CHECK (amount_cents >= 0),  -- NULL = the whole sale was cancelled
  cancelled boolean NOT NULL DEFAULT false,        -- this refund receipt was itself cancelled
  refunded_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_loyverse_refunds_sale ON public.loyverse_refunds (sale_receipt_number);
ALTER TABLE public.loyverse_refunds ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.loyverse_refunds FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.apply_loyverse_refunds(p_sale_number text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_order record;
  v_whole boolean;
  v_sum integer;
  v_at timestamptz;
  v_total integer;
  v_current integer;
  v_loyverse integer;
  v_target integer;
  v_void boolean;
  v_status text;
  v_ours boolean;
BEGIN
  SELECT id, total, status, refund_amount, refund_reason, refunded_at, loyverse_refund_cents
  INTO v_order
  FROM public.orders
  WHERE external_id = p_sale_number AND channel = 'Loyverse'
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN 'NO_SALE';
  END IF;

  SELECT COALESCE(bool_or(amount_cents IS NULL), false), COALESCE(sum(amount_cents), 0), max(refunded_at)
  INTO v_whole, v_sum, v_at
  FROM public.loyverse_refunds
  WHERE sale_receipt_number = p_sale_number AND NOT cancelled;

  v_total := COALESCE(v_order.total, 0);
  v_current := COALESCE(v_order.refund_amount, 0);
  v_loyverse := CASE WHEN v_whole THEN v_total ELSE LEAST(v_sum, v_total) END;

  -- If staff also refunded in Admin, keep the larger figure: never count the
  -- same money twice.
  v_ours := v_current = v_order.loyverse_refund_cents;
  v_target := CASE WHEN v_ours THEN v_loyverse ELSE GREATEST(v_current, v_loyverse) END;
  v_void := v_whole OR (v_total > 0 AND v_target >= v_total);

  v_status := v_order.status;
  IF v_void THEN
    v_status := 'CANCELLED';
  ELSIF v_status = 'CANCELLED' AND v_ours AND v_total > 0 AND v_order.loyverse_refund_cents >= v_total THEN
    -- The refund that voided this order was itself cancelled in Loyverse.
    v_status := 'COLLECTED';
  END IF;

  IF v_target = v_current AND v_status = v_order.status AND v_loyverse = v_order.loyverse_refund_cents THEN
    RETURN 'UNCHANGED';
  END IF;

  UPDATE public.orders SET
    status = v_status,
    loyverse_refund_cents = v_loyverse,
    refund_amount = CASE WHEN v_target > 0 OR v_void THEN v_target END,
    refund_reason = CASE
      WHEN NOT (v_target > 0 OR v_void) THEN NULL
      WHEN NOT v_ours AND v_order.refund_reason IS NOT NULL THEN v_order.refund_reason
      WHEN v_whole THEN 'Cancelled in Loyverse'
      ELSE 'Refunded in Loyverse' END,
    refunded_at = CASE WHEN v_target > 0 OR v_void THEN COALESCE(v_order.refunded_at, v_at, now()) END
  WHERE id = v_order.id;
  RETURN 'APPLIED';
END;
$$;

CREATE OR REPLACE FUNCTION public.record_loyverse_refund(
  p_receipt_number text,
  p_sale_number text,
  p_amount_cents integer,
  p_refunded_at timestamptz,
  p_cancelled boolean
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  INSERT INTO public.loyverse_refunds AS r
    (receipt_number, sale_receipt_number, amount_cents, cancelled, refunded_at)
  VALUES (p_receipt_number, p_sale_number, p_amount_cents,
          COALESCE(p_cancelled, false), COALESCE(p_refunded_at, now()))
  -- Cancelling cannot be undone in Loyverse, so a late, older copy of the
  -- receipt must not bring the refund back.
  ON CONFLICT (receipt_number) DO UPDATE SET cancelled = r.cancelled OR EXCLUDED.cancelled;

  RETURN public.apply_loyverse_refunds(p_sale_number);
END;
$$;

REVOKE ALL ON FUNCTION public.apply_loyverse_refunds(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.record_loyverse_refund(text, text, integer, timestamptz, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_loyverse_refunds(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.record_loyverse_refund(text, text, integer, timestamptz, boolean) TO service_role;
