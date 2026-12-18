-- Monthly arcade contest: extra Monsta Coin prizes for the places after the top 3.
--
-- OFF by default. Nothing changes for players until the owner switches it on in Admin > Arcade.
--   * The top 3 still win food with a claim code, exactly as before.
--   * When a contest ends and this is ON, the next players in the ranking are paid coins
--     automatically, by position, from a schedule the owner edits (coins per place).
--   * A hard cap on the total coins per contest. If the schedule would go over the cap,
--     paying stops before the limit is crossed; saving a schedule over the cap is refused.
--   * To be paid a player needs the contest's minimum Arcade Score, a COLLECTED order placed
--     during the contest, a normal (non-staff) account, and one account per phone number
--     (the same de-duplication the top 3 use).
--   * Every payment is recorded once (a contest cannot pay the same player twice).
--
-- Safe to run twice. Run it in the pieces marked PIECE 1 to PIECE 4.
-- The money value of a coin is NOT stored here; finance sets the schedule and the cap.

-- ===== PIECE 1: settings, a record of what was paid, and the points-log label =====
ALTER TABLE public.arcade_settings ADD COLUMN IF NOT EXISTS contest_coins_on boolean NOT NULL DEFAULT false;
ALTER TABLE public.arcade_settings ADD COLUMN IF NOT EXISTS contest_coins_schedule integer[] NOT NULL DEFAULT '{300,250,200,100,100,100,100}';
ALTER TABLE public.arcade_settings ADD COLUMN IF NOT EXISTS contest_coins_cap integer NOT NULL DEFAULT 1150;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'arcade_settings_contest_coins_check') THEN
    ALTER TABLE public.arcade_settings ADD CONSTRAINT arcade_settings_contest_coins_check
      CHECK (contest_coins_cap >= 0 AND 0 <= ALL (contest_coins_schedule) AND COALESCE(array_length(contest_coins_schedule, 1), 0) <= 17);
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.arcade_contest_coin_awards (
  contest_id uuid NOT NULL REFERENCES public.arcade_contests(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  place smallint NOT NULL CHECK (place >= 4),
  coins integer NOT NULL CHECK (coins > 0),
  total_score integer NOT NULL,
  awarded_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (contest_id, user_id),
  UNIQUE (contest_id, place)
);
ALTER TABLE public.arcade_contest_coin_awards ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.arcade_contest_coin_awards FROM PUBLIC, anon, authenticated;

ALTER TABLE public.engagement_points_log DROP CONSTRAINT IF EXISTS engagement_points_log_source_check;
ALTER TABLE public.engagement_points_log ADD CONSTRAINT engagement_points_log_source_check
  CHECK (source IN ('arcade_trex', 'arcade_speed_grab', 'munchman_streak', 'munchman_win', 'arcade_goal', 'arcade_welcome', 'arcade_contest'));

-- ===== PIECE 2: who would be paid, and the payment itself (internal) =====
-- The plan: place 4 onwards, in ranking order, among players who qualify. No money moves here.
CREATE OR REPLACE FUNCTION public.arcade_contest_coin_plan(p_contest uuid)
RETURNS TABLE (place integer, user_id uuid, coins integer, total_score integer)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  s public.arcade_settings;
  r record;
  i integer := 0;
  v_total integer := 0;
  v_coins integer;
BEGIN
  SELECT * INTO s FROM public.arcade_settings WHERE id;
  FOR r IN
    SELECT rk.user_id AS uid, rk.total AS tot
    FROM public.arcade_contest_ranking(p_contest, true) rk
    JOIN public.profiles p ON p.id = rk.user_id
    JOIN public.arcade_contests c ON c.id = p_contest
    WHERE rk.rnk > 3
      AND COALESCE(p.role, 'user') = 'user'
      AND EXISTS (
        SELECT 1 FROM public.orders o
        WHERE o.user_id = rk.user_id AND o.status = 'COLLECTED'
          AND o.created_at >= c.starts_at AND o.created_at < c.ends_at
      )
    ORDER BY rk.rnk
  LOOP
    i := i + 1;
    EXIT WHEN i > COALESCE(array_length(s.contest_coins_schedule, 1), 0);
    v_coins := s.contest_coins_schedule[i];
    EXIT WHEN v_total + v_coins > s.contest_coins_cap;   -- hard stop: never cross the cap
    IF v_coins > 0 THEN
      v_total := v_total + v_coins;
      place := 3 + i; user_id := r.uid; coins := v_coins; total_score := r.tot;
      RETURN NEXT;
    END IF;
  END LOOP;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.arcade_contest_coin_plan(uuid) FROM PUBLIC, anon, authenticated;

-- Pays the plan once. Does nothing when the switch is off.
CREATE OR REPLACE FUNCTION public.arcade_pay_contest_coins(p_contest uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_on boolean;
  r record;
  v_paid integer := 0;
  v_inserted integer;
BEGIN
  SELECT contest_coins_on INTO v_on FROM public.arcade_settings WHERE id;
  IF NOT COALESCE(v_on, false) THEN RETURN 0; END IF;
  FOR r IN SELECT * FROM public.arcade_contest_coin_plan(p_contest) LOOP
    INSERT INTO public.arcade_contest_coin_awards (contest_id, user_id, place, coins, total_score)
    VALUES (p_contest, r.user_id, r.place, r.coins, r.total_score)
    ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS v_inserted = ROW_COUNT;
    IF v_inserted > 0 THEN
      UPDATE public.profiles SET points = COALESCE(points, 0) + r.coins WHERE id = r.user_id;
      INSERT INTO public.engagement_points_log (user_id, source, points) VALUES (r.user_id, 'arcade_contest', r.coins);
      v_paid := v_paid + r.coins;
    END IF;
  END LOOP;
  RETURN v_paid;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.arcade_pay_contest_coins(uuid) FROM PUBLIC, anon, authenticated;

-- ===== PIECE 3: month-end pick (same as before, plus the coin prizes) =====
-- If paying coins ever fails, the top-3 winners are still picked: the payment runs in its own block.
CREATE OR REPLACE FUNCTION public.finalize_arcade_contests()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  c record;
  pz record;
  w record;
  v_code text;
BEGIN
  FOR c IN
    SELECT * FROM public.arcade_contests
    WHERE active AND finalized_at IS NULL AND ends_at <= now()
    FOR UPDATE SKIP LOCKED
  LOOP
    FOR pz IN SELECT * FROM public.arcade_contest_prizes WHERE contest_id = c.id ORDER BY rank LOOP
      SELECT rk.user_id, rk.total INTO w
      FROM public.arcade_contest_ranking(c.id, true) rk
      WHERE rk.rnk = pz.rank;
      IF FOUND THEN
        LOOP
          v_code := public.generate_unique_redemption_code();
          EXIT WHEN NOT EXISTS (SELECT 1 FROM public.arcade_contest_winners WHERE claim_code = v_code)
                AND NOT EXISTS (SELECT 1 FROM public.monthly_prizes WHERE claim_code = v_code);
        END LOOP;
        INSERT INTO public.arcade_contest_winners (contest_id, rank, user_id, first_name, total_score, claim_code)
        VALUES (c.id, pz.rank, w.user_id,
                (SELECT NULLIF(split_part(trim(both from COALESCE(p.name, '')), ' ', 1), '')
                 FROM public.profiles p WHERE p.id = w.user_id),
                w.total, v_code)
        ON CONFLICT DO NOTHING;
      END IF;
    END LOOP;

    BEGIN
      PERFORM public.arcade_pay_contest_coins(c.id);
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'contest coin prizes failed for %: %', c.id, SQLERRM;
    END;

    UPDATE public.arcade_contests SET finalized_at = now() WHERE id = c.id;
  END LOOP;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.finalize_arcade_contests() FROM PUBLIC, anon, authenticated;

-- ===== PIECE 4: the owner's controls (admin only) =====
CREATE OR REPLACE FUNCTION public.admin_get_contest_coin_prizes()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'permission denied: admin only';
  END IF;
  RETURN (SELECT jsonb_build_object(
    'on', contest_coins_on,
    'schedule', to_jsonb(contest_coins_schedule),
    'cap', contest_coins_cap,
    'schedule_total', COALESCE((SELECT SUM(x) FROM unnest(contest_coins_schedule) x), 0)
  ) FROM public.arcade_settings WHERE id);
END;
$$;
REVOKE EXECUTE ON FUNCTION public.admin_get_contest_coin_prizes() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_get_contest_coin_prizes() TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_set_contest_coin_prizes(p_on boolean, p_schedule integer[], p_cap integer)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_total integer;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'permission denied: admin only';
  END IF;
  IF p_schedule IS NULL OR p_cap IS NULL OR p_on IS NULL THEN
    RAISE EXCEPTION 'switch, schedule and cap are all required';
  END IF;
  IF COALESCE(array_length(p_schedule, 1), 0) > 17 THEN
    RAISE EXCEPTION 'at most 17 extra places (places 4 to 20)';
  END IF;
  IF EXISTS (SELECT 1 FROM unnest(p_schedule) x WHERE x IS NULL OR x < 0) THEN
    RAISE EXCEPTION 'coins per place cannot be negative';
  END IF;
  SELECT COALESCE(SUM(x), 0) INTO v_total FROM unnest(p_schedule) x;
  IF v_total > p_cap THEN
    RAISE EXCEPTION 'the schedule adds up to % coins, which is over the cap of %', v_total, p_cap;
  END IF;
  UPDATE public.arcade_settings
  SET contest_coins_on = p_on, contest_coins_schedule = p_schedule, contest_coins_cap = p_cap
  WHERE id;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.admin_set_contest_coin_prizes(boolean, integer[], integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_set_contest_coin_prizes(boolean, integer[], integer) TO authenticated;

-- Who is (or was) paid for a contest. Paid contests show what was actually paid; others show the plan.
CREATE OR REPLACE FUNCTION public.admin_preview_contest_coin_prizes(p_contest uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_paid boolean;
  v_rows jsonb;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'permission denied: admin only';
  END IF;
  v_paid := EXISTS (SELECT 1 FROM public.arcade_contest_coin_awards WHERE contest_id = p_contest);
  IF v_paid THEN
    SELECT COALESCE(jsonb_agg(jsonb_build_object('place', a.place, 'name', NULLIF(split_part(trim(both from COALESCE(p.name, '')), ' ', 1), ''),
                                                 'coins', a.coins, 'score', a.total_score) ORDER BY a.place), '[]'::jsonb)
    INTO v_rows
    FROM public.arcade_contest_coin_awards a LEFT JOIN public.profiles p ON p.id = a.user_id
    WHERE a.contest_id = p_contest;
  ELSE
    SELECT COALESCE(jsonb_agg(jsonb_build_object('place', pl.place, 'name', NULLIF(split_part(trim(both from COALESCE(p.name, '')), ' ', 1), ''),
                                                 'coins', pl.coins, 'score', pl.total_score) ORDER BY pl.place), '[]'::jsonb)
    INTO v_rows
    FROM public.arcade_contest_coin_plan(p_contest) pl LEFT JOIN public.profiles p ON p.id = pl.user_id;
  END IF;
  RETURN jsonb_build_object('paid', v_paid, 'rows', v_rows);
END;
$$;
REVOKE EXECUTE ON FUNCTION public.admin_preview_contest_coin_prizes(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_preview_contest_coin_prizes(uuid) TO authenticated;
