-- Automatic switch of the weekly game-coin settings.
--
-- Owner decision (1 Dec 2026): open on Option A (more coins) as a launch bonus for
-- December and January, then move to Option B from Monday 1 February 2027,
-- automatically. Finance has not confirmed the numbers yet.
--
--   * arcade_settings_schedule holds a future set of settings and the moment it starts.
--   * apply_due_arcade_schedule() copies any due set into arcade_settings, once.
--     It only touches the ladder and welcome numbers listed below.
--   * If the pg_cron extension is available, a job runs the function every 5 minutes.
--     (Where it is not available, for example the CI database, nothing is scheduled.)
--
-- Safe to run twice. To cancel the switch before it happens:
--   DELETE FROM public.arcade_settings_schedule WHERE applied_at IS NULL;

CREATE TABLE IF NOT EXISTS public.arcade_settings_schedule (
  id bigserial PRIMARY KEY,
  effective_from timestamptz NOT NULL,
  settings jsonb NOT NULL,
  note text,
  applied_at timestamptz
);
ALTER TABLE public.arcade_settings_schedule ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.arcade_settings_schedule FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.apply_due_arcade_schedule()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  r record;
  v_applied integer := 0;
BEGIN
  FOR r IN
    SELECT id, settings FROM public.arcade_settings_schedule
    WHERE applied_at IS NULL AND effective_from <= now()
    ORDER BY effective_from, id
    FOR UPDATE
  LOOP
    UPDATE public.arcade_settings SET
      ladder_m1_step_xp    = COALESCE((r.settings->>'ladder_m1_step_xp')::integer,    ladder_m1_step_xp),
      ladder_m1_step_coins = COALESCE((r.settings->>'ladder_m1_step_coins')::integer, ladder_m1_step_coins),
      ladder_m1_week_max   = COALESCE((r.settings->>'ladder_m1_week_max')::integer,   ladder_m1_week_max),
      ladder_m1_total_max  = COALESCE((r.settings->>'ladder_m1_total_max')::integer,  ladder_m1_total_max),
      ladder_m2_step_xp    = COALESCE((r.settings->>'ladder_m2_step_xp')::integer,    ladder_m2_step_xp),
      ladder_m2_step_coins = COALESCE((r.settings->>'ladder_m2_step_coins')::integer, ladder_m2_step_coins),
      ladder_m2_week_max   = COALESCE((r.settings->>'ladder_m2_week_max')::integer,   ladder_m2_week_max),
      ladder_m2_window_max = COALESCE((r.settings->>'ladder_m2_window_max')::integer, ladder_m2_window_max),
      welcome_coins        = COALESCE((r.settings->>'welcome_coins')::integer,        welcome_coins)
    WHERE id;
    UPDATE public.arcade_settings_schedule SET applied_at = now() WHERE id = r.id;
    v_applied := v_applied + 1;
  END LOOP;
  RETURN v_applied;
END;
$$;
REVOKE ALL ON FUNCTION public.apply_due_arcade_schedule() FROM PUBLIC, anon, authenticated;

-- Option B from Monday 1 February 2027, 00:00 Malaysia time.
INSERT INTO public.arcade_settings_schedule (effective_from, settings, note)
SELECT TIMESTAMPTZ '2027-02-01 00:00:00+08',
       '{"ladder_m1_step_xp":1000,"ladder_m1_step_coins":3,"ladder_m1_week_max":15,"ladder_m1_total_max":60,
         "ladder_m2_step_xp":1500,"ladder_m2_step_coins":2,"ladder_m2_week_max":10,"ladder_m2_window_max":40}'::jsonb,
       'Option B from 1 Feb 2027 (launch bonus ends)'
WHERE NOT EXISTS (SELECT 1 FROM public.arcade_settings_schedule WHERE note = 'Option B from 1 Feb 2027 (launch bonus ends)');

-- Run the check every 5 minutes, when pg_cron is available.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'pg_cron') THEN
    CREATE EXTENSION IF NOT EXISTS pg_cron;
    PERFORM cron.schedule('arcade-apply-schedule', '*/5 * * * *', 'SELECT public.apply_due_arcade_schedule()');
  END IF;
END $$;
