-- Regression test for 20261202000000_arcade_option_b_schedule.sql.
-- Run via `npm run test:db`. One transaction, rolled back.
BEGIN;

DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
END $$;

CREATE TABLE arcade_settings (
  id boolean PRIMARY KEY DEFAULT true,
  goal_score integer DEFAULT 1000,
  ladder_m1_step_xp integer, ladder_m1_step_coins integer, ladder_m1_week_max integer, ladder_m1_total_max integer,
  ladder_m2_step_xp integer, ladder_m2_step_coins integer, ladder_m2_week_max integer, ladder_m2_window_max integer,
  welcome_coins integer, welcome_min_trex integer DEFAULT 300
);
-- Option A is live.
INSERT INTO arcade_settings VALUES (true, 1000, 1000, 5, 25, 100, 1500, 3, 15, 60, 5, 300);

\i supabase/migrations/20261202000000_arcade_option_b_schedule.sql
\i supabase/migrations/20261202000000_arcade_option_b_schedule.sql

CREATE FUNCTION pg_temp.expect(p_ok boolean, p_msg text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF NOT p_ok THEN RAISE EXCEPTION 'FAIL: %', p_msg; END IF; END $$;

-- Running the migration twice leaves one scheduled switch, for 1 Feb 2027 00:00 Malaysia time.
SELECT pg_temp.expect((SELECT count(*) FROM arcade_settings_schedule) = 1, 'exactly one scheduled switch');
SELECT pg_temp.expect((SELECT effective_from FROM arcade_settings_schedule) = TIMESTAMPTZ '2027-02-01 00:00:00+08', 'starts 1 Feb 2027 00:00 MYT');

-- Before the date nothing changes (now() is before 2027 in this check is not guaranteed, so test with a moved date).
UPDATE arcade_settings_schedule SET effective_from = now() + interval '1 day';
SELECT pg_temp.expect(public.apply_due_arcade_schedule() = 0, 'nothing applied before the date');
SELECT pg_temp.expect((SELECT ladder_m1_week_max FROM arcade_settings) = 25, 'still Option A before the date');

-- After the date it switches to Option B, once.
UPDATE arcade_settings_schedule SET effective_from = now() - interval '1 minute';
SELECT pg_temp.expect(public.apply_due_arcade_schedule() = 1, 'applied once when due');
SELECT pg_temp.expect((SELECT (ladder_m1_step_coins, ladder_m1_week_max, ladder_m1_total_max, ladder_m2_step_coins, ladder_m2_week_max, ladder_m2_window_max) = (3, 15, 60, 2, 10, 40) FROM arcade_settings), 'Option B values in place');
SELECT pg_temp.expect((SELECT welcome_coins FROM arcade_settings) = 5, 'welcome bonus unchanged');
SELECT pg_temp.expect((SELECT welcome_min_trex FROM arcade_settings) = 300, 'other settings untouched');
SELECT pg_temp.expect((SELECT applied_at IS NOT NULL FROM arcade_settings_schedule), 'marked as applied');

-- A later manual change is not overwritten: the switch never runs twice.
UPDATE arcade_settings SET ladder_m1_week_max = 20;
SELECT pg_temp.expect(public.apply_due_arcade_schedule() = 0, 'second call does nothing');
SELECT pg_temp.expect((SELECT ladder_m1_week_max FROM arcade_settings) = 20, 'manual change kept');

-- Customers and visitors cannot read the schedule or run the function.
SET LOCAL ROLE authenticated;
DO $$ BEGIN
  BEGIN PERFORM 1 FROM public.arcade_settings_schedule; RAISE EXCEPTION 'FAIL: authenticated can read the schedule';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM public.apply_due_arcade_schedule(); RAISE EXCEPTION 'FAIL: authenticated can run the function';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;

ROLLBACK;
