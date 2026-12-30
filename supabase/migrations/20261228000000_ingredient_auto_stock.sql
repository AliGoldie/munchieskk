-- Ingredient stock follows orders.
--
-- One pair of triggers on orders, so every sales path is covered (website,
-- rewards, GrabFood entries, Loyverse counter sales, cancels) without changing
-- place_order / cancel_order or any other existing function.
--
-- * A new order (or a change to its items) takes its recipe ingredients.
-- * A cancelled order gives them back, EXCEPT when it was marked as waste, or
--   was already collected (a refund). A GrabFood entry correction gives back.
-- * order_ingredient_usage remembers what each order took, so nothing is taken
--   or given back twice, and editing a recipe never changes past orders.
-- * Stock may go below zero: it means more was sold than was counted in.
-- * A problem here never blocks an order; it only logs a warning.
-- Safe to run twice.

-- 1) Stock can hold part units (recipes may use 0.1 kg).
DO $$
BEGIN
  IF (SELECT data_type FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'ingredients' AND column_name = 'stock_quantity') = 'integer' THEN
    ALTER TABLE public.ingredients ALTER COLUMN stock_quantity TYPE numeric;
  END IF;
  IF (SELECT data_type FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'ingredient_adjustments' AND column_name = 'new_quantity') = 'integer' THEN
    ALTER TABLE public.ingredient_adjustments
      ALTER COLUMN old_quantity TYPE numeric,
      ALTER COLUMN new_quantity TYPE numeric;
  END IF;
END $$;

-- 2) Which ingredient is used when a customer picks a meat.
CREATE TABLE IF NOT EXISTS public.meat_stock_map (
  kind text NOT NULL,
  meat text NOT NULL,
  ingredient_id uuid NOT NULL REFERENCES public.ingredients(id) ON DELETE CASCADE,
  PRIMARY KEY (kind, meat)
);
ALTER TABLE public.meat_stock_map ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Admins can manage meat stock map" ON public.meat_stock_map;
CREATE POLICY "Admins can manage meat stock map" ON public.meat_stock_map
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

-- The rows (which ingredient each meat uses) are recipe data, so they are added
-- directly in the database and never kept in this repository.

-- 3) What one order's items need.
CREATE OR REPLACE FUNCTION public.order_ingredient_needs(p_items jsonb)
RETURNS TABLE (ingredient_id uuid, quantity numeric)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
#variable_conflict use_column
DECLARE
  v_line jsonb;
  v_addon jsonb;
  v_choice jsonb;
  v_slot record;
  v_id text;
  v_type text;
  v_pick text;
  v_meat text;
  v_default text;
  v_from uuid;
  v_to uuid;
  v_qty numeric;
  v_unit jsonb;          -- ingredient id -> amount, for ONE unit of the line
  v_burger jsonb;        -- the same, for a burger picked onto a platter
  v_total jsonb := '{}'::jsonb;
  v_has_meat boolean;
  r record;
BEGIN
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' THEN
    RETURN;
  END IF;

  FOR v_line IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_qty := COALESCE((v_line->>'quantity')::numeric, 1);
    CONTINUE WHEN v_qty <= 0;

    -- Counter (Loyverse) lines carry no menu id, only the Loyverse item id.
    v_id := v_line->>'id';
    IF v_id IS NULL AND v_line->>'loyverse_item_id' IS NOT NULL THEN
      SELECT id::text INTO v_id FROM public.menu_items
      WHERE loyverse_item_id = v_line->>'loyverse_item_id' LIMIT 1;
    END IF;

    -- Old GrabFood entries list add-ons as their own lines.
    v_type := 'menu_item';
    IF NOT EXISTS (SELECT 1 FROM public.menu_items WHERE id::text = v_id) THEN
      v_type := 'addon';
    END IF;

    SELECT COALESCE(jsonb_object_agg(ri.ingredient_id::text, ri.quantity_per_unit), '{}'::jsonb)
    INTO v_unit
    FROM public.recipe_items ri
    WHERE ri.parent_type = v_type AND ri.parent_id = v_id;

    -- A burger's own recipe lists its meat; a platter's does not.
    v_has_meat := EXISTS (
      SELECT 1 FROM public.meat_stock_map m WHERE v_unit ? m.ingredient_id::text);

    FOR v_slot IN
      SELECT slot_no, default_meat, kind, pick_category FROM public.swap_slots
      WHERE menu_item_id = v_id ORDER BY slot_no
    LOOP
      v_choice := (
        SELECT c FROM jsonb_array_elements(
          CASE WHEN jsonb_typeof(v_line->'choices') = 'array' THEN v_line->'choices' ELSE '[]'::jsonb END) AS c
        WHERE c->>'slot' = v_slot.slot_no::text LIMIT 1);

      IF v_slot.pick_category IS NOT NULL THEN
        -- Platter slot where the customer picks a whole burger: take that
        -- burger's recipe, less whatever every such burger shares AND the
        -- platter recipe already counts, so nothing is counted twice.
        v_pick := v_choice->>'item_id';
        CONTINUE WHEN v_pick IS NULL;

        SELECT COALESCE(jsonb_object_agg(ri.ingredient_id::text, ri.quantity_per_unit), '{}'::jsonb)
        INTO v_burger
        FROM public.recipe_items ri
        WHERE ri.parent_type = 'menu_item' AND ri.parent_id = v_pick;

        FOR r IN
          SELECT ri.ingredient_id::text AS k, min(ri.quantity_per_unit) AS q
          FROM public.recipe_items ri
          JOIN public.menu_items mi ON mi.id::text = ri.parent_id
          WHERE ri.parent_type = 'menu_item' AND mi.category = v_slot.pick_category
          GROUP BY ri.ingredient_id
          HAVING count(*) = (
            SELECT count(DISTINCT ri2.parent_id) FROM public.recipe_items ri2
            JOIN public.menu_items mi2 ON mi2.id::text = ri2.parent_id
            WHERE ri2.parent_type = 'menu_item' AND mi2.category = v_slot.pick_category)
        LOOP
          IF v_burger ? r.k AND v_unit ? r.k THEN
            v_burger := jsonb_set(v_burger, ARRAY[r.k], to_jsonb(GREATEST(0, (v_burger->>r.k)::numeric - r.q)));
          END IF;
        END LOOP;

        v_meat := v_choice->>'meat';
        SELECT default_meat INTO v_default FROM public.swap_slots
        WHERE menu_item_id = v_pick AND slot_no = 1 AND pick_category IS NULL;
        IF v_meat IS NOT NULL AND v_meat IS DISTINCT FROM v_default THEN
          SELECT m.ingredient_id INTO v_to FROM public.meat_stock_map m
          WHERE m.kind = v_slot.kind AND m.meat = v_meat;
          SELECT m.ingredient_id INTO v_from FROM public.meat_stock_map m
          WHERE v_burger ? m.ingredient_id::text
          ORDER BY (m.kind = v_slot.kind AND m.meat = v_default) DESC, m.kind, m.meat LIMIT 1;
          IF v_to IS NOT NULL AND v_from IS NOT NULL THEN
            v_burger := jsonb_set(v_burger, ARRAY[v_from::text],
              to_jsonb(GREATEST(0, (v_burger->>v_from::text)::numeric - 1)));
            v_burger := jsonb_set(v_burger, ARRAY[v_to::text],
              to_jsonb(COALESCE((v_burger->>v_to::text)::numeric, 0) + 1));
          END IF;
        END IF;

        FOR r IN SELECT key, value FROM jsonb_each_text(v_burger)
        LOOP
          v_total := jsonb_set(v_total, ARRAY[r.key],
            to_jsonb(COALESCE((v_total->>r.key)::numeric, 0) + r.value::numeric * v_qty));
        END LOOP;
      ELSE
        v_meat := COALESCE(v_choice->>'meat', v_slot.default_meat);
        SELECT m.ingredient_id INTO v_to FROM public.meat_stock_map m
        WHERE m.kind = v_slot.kind AND m.meat = v_meat;
        CONTINUE WHEN v_to IS NULL;

        IF NOT v_has_meat THEN
          -- Platter with fixed slots: each slot is one patty of the chosen meat.
          v_unit := jsonb_set(v_unit, ARRAY[v_to::text],
            to_jsonb(COALESCE((v_unit->>v_to::text)::numeric, 0) + 1));
        ELSIF v_meat <> v_slot.default_meat THEN
          -- Burger with a swap: one patty out of the recipe, the chosen one in.
          SELECT m.ingredient_id INTO v_from FROM public.meat_stock_map m
          WHERE v_unit ? m.ingredient_id::text
          ORDER BY (m.kind = v_slot.kind AND m.meat = v_slot.default_meat) DESC, m.kind, m.meat LIMIT 1;
          IF v_from IS NOT NULL THEN
            v_unit := jsonb_set(v_unit, ARRAY[v_from::text],
              to_jsonb(GREATEST(0, (v_unit->>v_from::text)::numeric - 1)));
            v_unit := jsonb_set(v_unit, ARRAY[v_to::text],
              to_jsonb(COALESCE((v_unit->>v_to::text)::numeric, 0) + 1));
          END IF;
        END IF;
      END IF;
    END LOOP;

    -- The line itself, then its add-ons (each entry is one per unit).
    FOR r IN SELECT key, value FROM jsonb_each_text(v_unit)
    LOOP
      v_total := jsonb_set(v_total, ARRAY[r.key],
        to_jsonb(COALESCE((v_total->>r.key)::numeric, 0) + r.value::numeric * v_qty));
    END LOOP;

    IF jsonb_typeof(v_line->'selectedAddons') = 'array' THEN
      FOR v_addon IN SELECT * FROM jsonb_array_elements(v_line->'selectedAddons')
      LOOP
        FOR r IN
          SELECT ri.ingredient_id::text AS k, ri.quantity_per_unit AS q
          FROM public.recipe_items ri
          WHERE ri.parent_type = 'addon' AND ri.parent_id = v_addon->>'id'
        LOOP
          v_total := jsonb_set(v_total, ARRAY[r.k],
            to_jsonb(COALESCE((v_total->>r.k)::numeric, 0) + r.q * v_qty));
        END LOOP;
      END LOOP;
    END IF;
  END LOOP;

  RETURN QUERY
  SELECT t.key::uuid, t.value::numeric FROM jsonb_each_text(v_total) AS t
  WHERE t.value::numeric > 0;
END;
$$;

-- 4) What each order has taken.
CREATE TABLE IF NOT EXISTS public.order_ingredient_usage (
  order_id text NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  ingredient_id uuid NOT NULL REFERENCES public.ingredients(id) ON DELETE CASCADE,
  quantity numeric NOT NULL,
  PRIMARY KEY (order_id, ingredient_id)
);
ALTER TABLE public.order_ingredient_usage ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Admins can read order ingredient usage" ON public.order_ingredient_usage;
CREATE POLICY "Admins can read order ingredient usage" ON public.order_ingredient_usage
  FOR SELECT USING (public.is_admin());

-- 5) Keep stock in step. Runs at the end of the transaction, so that
--    cancel_order() has already written its waste_log rows.
CREATE OR REPLACE FUNCTION public.sync_order_ingredients()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_order record;
  v_cancelled boolean;
  r record;
BEGIN
  BEGIN
    SELECT id, status, items, channel, cancel_reason INTO v_order
    FROM public.orders WHERE id = NEW.id;
    IF NOT FOUND THEN
      RETURN NULL;
    END IF;
    v_cancelled := v_order.status IS NOT DISTINCT FROM 'CANCELLED';

    IF v_cancelled THEN
      -- Only the moment of cancelling can give stock back.
      IF TG_OP = 'UPDATE' THEN
        IF OLD.status IS NOT DISTINCT FROM 'CANCELLED' THEN
          RETURN NULL;
        END IF;
        -- Already handed over: a refund does not put food back.
        IF OLD.status IS NOT DISTINCT FROM 'COLLECTED'
           AND NOT (v_order.channel IS NOT DISTINCT FROM 'Grab'
                    AND v_order.cancel_reason IS NOT DISTINCT FROM 'GrabFood entry corrected') THEN
          RETURN NULL;
        END IF;
      END IF;
      IF EXISTS (SELECT 1 FROM public.waste_log w WHERE w.order_id::text = v_order.id) THEN
        RETURN NULL;
      END IF;
    END IF;

    -- Always in the same ingredient order, so two orders cannot deadlock.
    FOR r IN
      SELECT COALESCE(n.ingredient_id, u.ingredient_id) AS ingredient_id,
             COALESCE(n.quantity, 0) AS wanted,
             COALESCE(n.quantity, 0) - COALESCE(u.quantity, 0) AS change
      FROM (SELECT * FROM public.order_ingredient_needs(
              CASE WHEN v_cancelled THEN '[]'::jsonb ELSE v_order.items END)) n
      FULL JOIN (SELECT ingredient_id, quantity FROM public.order_ingredient_usage
                 WHERE order_id = v_order.id) u ON u.ingredient_id = n.ingredient_id
      ORDER BY 1
    LOOP
      CONTINUE WHEN r.change = 0;

      UPDATE public.ingredients
      SET stock_quantity = stock_quantity - r.change
      WHERE id = r.ingredient_id;

      IF r.wanted = 0 THEN
        DELETE FROM public.order_ingredient_usage
        WHERE order_id = v_order.id AND ingredient_id = r.ingredient_id;
      ELSE
        INSERT INTO public.order_ingredient_usage (order_id, ingredient_id, quantity)
        VALUES (v_order.id, r.ingredient_id, r.wanted)
        ON CONFLICT (order_id, ingredient_id) DO UPDATE SET quantity = EXCLUDED.quantity;
      END IF;
    END LOOP;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'ingredient stock not updated for order %: %', NEW.id, SQLERRM;
  END;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.order_ingredient_needs(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.sync_order_ingredients() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_order_ingredients_insert ON public.orders;
CREATE CONSTRAINT TRIGGER trg_order_ingredients_insert
AFTER INSERT ON public.orders
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
EXECUTE FUNCTION public.sync_order_ingredients();

DROP TRIGGER IF EXISTS trg_order_ingredients_update ON public.orders;
CREATE CONSTRAINT TRIGGER trg_order_ingredients_update
AFTER UPDATE OF items, status ON public.orders
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
WHEN (NEW.items IS DISTINCT FROM OLD.items
      OR (NEW.status IS NOT DISTINCT FROM 'CANCELLED') IS DISTINCT FROM (OLD.status IS NOT DISTINCT FROM 'CANCELLED'))
EXECUTE FUNCTION public.sync_order_ingredients();
