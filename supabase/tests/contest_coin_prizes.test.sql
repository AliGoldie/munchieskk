-- Extra Monsta Coin prizes for contest places 4 and below (20261210000000_contest_coin_prizes.sql):
-- off by default, who qualifies, the schedule, the hard cap, paid once, admin-only controls.
-- Regression test for 20261016000000_arcade_contests.sql:
-- server-side score check, weekly goal bonus, contest ranking (best per game,
-- ties, minimum score, one account per phone), winners and claim codes,
-- first-name-only public view, admin view, and who can call what.
--
-- Run via `npm run test:db`. Wrapped in one transaction that is rolled back.

BEGIN;

CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid
LANGUAGE sql STABLE AS $$
  SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid;
$$;
GRANT USAGE ON SCHEMA auth TO authenticated, anon;
GRANT EXECUTE ON FUNCTION auth.uid() TO authenticated, anon;

CREATE TABLE profiles (
  id uuid PRIMARY KEY,
  role text DEFAULT 'user',
  points integer DEFAULT 0,
  name text,
  phone text,
  game_streak integer DEFAULT 0,
  last_game_date date,
  created_at timestamptz DEFAULT now()
);
CREATE TABLE orders (
  id text PRIMARY KEY,
  user_id uuid,
  status text,
  total integer,
  created_at timestamptz DEFAULT now()
);
CREATE TABLE game_plays (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  game_name text NOT NULL DEFAULT 'munch_man',
  played_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  reward_claimed boolean DEFAULT false,
  score integer,
  points_awarded integer NOT NULL DEFAULT 0
);
GRANT SELECT, INSERT ON game_plays TO authenticated;
CREATE TABLE engagement_points_log (
  id bigserial PRIMARY KEY,
  user_id uuid,
  source text NOT NULL CONSTRAINT engagement_points_log_source_check
    CHECK (source IN ('arcade_trex', 'arcade_speed_grab', 'munchman_streak', 'munchman_win')),
  points integer,
  awarded_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE monthly_prizes (claim_code text);

CREATE FUNCTION public.is_admin() RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role = 'admin');
$$;
CREATE FUNCTION public.generate_unique_redemption_code() RETURNS text LANGUAGE sql AS $$
  SELECT upper(substr(md5(random()::text), 1, 6));
$$;

\i supabase/migrations/20261012000002_arcade_points_grace_period.sql
\i supabase/migrations/20261016000000_arcade_contests.sql
\i supabase/migrations/20261017000000_munchman_match_games.sql
\i supabase/migrations/20261019000000_arcade_score_cap.sql
\i supabase/migrations/20261031000000_leaderboard.sql
\i supabase/migrations/20261020000000_contest_claim_needs_phone.sql
\i supabase/migrations/20261023000000_weekly_goal_rules.sql
\i supabase/migrations/20261121000000_game_coin_ladder.sql
\i supabase/migrations/20261210000000_contest_coin_prizes.sql
CREATE FUNCTION pg_temp.expect(p_ok boolean, p_msg text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF NOT p_ok THEN RAISE EXCEPTION 'FAIL: %', p_msg; END IF; END $$;
CREATE FUNCTION pg_temp.expect_error(p_sql text, p_expected text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    EXECUTE p_sql;
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE p_expected || '%' THEN
      RAISE EXCEPTION 'FAIL: expected error "%" but got "%"', p_expected, SQLERRM;
    END IF;
    RETURN;
  END;
  RAISE EXCEPTION 'FAIL: expected error "%" but the call succeeded', p_expected;
END $$;
CREATE FUNCTION pg_temp.as_user(p_id text) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claim.sub', p_id, false);
$$;

CREATE FUNCTION pg_temp.pts(p_id text) RETURNS integer LANGUAGE sql AS $$
  SELECT COALESCE(points, 0) FROM public.profiles WHERE id = p_id::uuid $$;

DO $$
DECLARE
  adm text := 'a0000000-0000-0000-0000-0000000000aa';
  cA uuid; cB uuid;
  n integer;
  i integer;
  s record;
  r jsonb;
  pid text;
BEGIN
  -- people: admin, 15 players (p1 top ... p15), one staff account
  INSERT INTO profiles (id, role, name, phone) VALUES (adm::uuid, 'admin', 'Owner', '0120000000');
  FOR i IN 1..15 LOOP
    INSERT INTO profiles (id, role, name, phone)
    VALUES (('a0000000-0000-0000-0000-0000000000' || lpad(i::text, 2, '0'))::uuid,
            CASE WHEN i = 6 THEN 'staff' ELSE 'user' END,
            'Player' || i || ' Lastname',
            CASE WHEN i = 9 THEN '0121000008' ELSE '01210000' || lpad(i::text, 2, '0') END);   -- p9 shares p8's number
  END LOOP;

  -- contest A: nobody played, the switch is off
  INSERT INTO public.arcade_contests (title, starts_at, ends_at) VALUES ('A', now() - interval '40 days', now() - interval '30 days') RETURNING id INTO cA;
  -- contest B: scores, order history
  INSERT INTO public.arcade_contests (title, starts_at, ends_at) VALUES ('B', now() - interval '20 days', now() - interval '1 day') RETURNING id INTO cB;
  INSERT INTO public.arcade_contest_prizes (contest_id, rank, prize_name) VALUES (cB, 1, 'Burger'), (cB, 2, 'Fries'), (cB, 3, 'Drink');
  FOR i IN 1..15 LOOP
    INSERT INTO arcade_scores (user_id, game, score, run_seconds, scored_at)
    VALUES (('a0000000-0000-0000-0000-0000000000' || lpad(i::text, 2, '0'))::uuid, 'trex_runner',
            CASE i WHEN 1 THEN 3000 WHEN 2 THEN 2800 WHEN 3 THEN 2600 WHEN 4 THEN 2400 WHEN 5 THEN 2200 WHEN 6 THEN 2000 WHEN 7 THEN 1800
                   WHEN 8 THEN 1600 WHEN 9 THEN 1400 WHEN 10 THEN 1200 WHEN 11 THEN 1000 WHEN 12 THEN 900 WHEN 13 THEN 800 WHEN 14 THEN 700 ELSE 600 END,
            120, now() - interval '5 days');
  END LOOP;
  -- collected orders placed during the contest: everyone except p5 (none) and p7 (order before the contest)
  FOR i IN 1..15 LOOP
    IF i NOT IN (5, 7) THEN
      INSERT INTO orders (id, user_id, status, total, created_at)
      VALUES ('o' || i, ('a0000000-0000-0000-0000-0000000000' || lpad(i::text, 2, '0'))::uuid, 'COLLECTED', 3000, now() - interval '6 days');
    END IF;
  END LOOP;
  INSERT INTO orders (id, user_id, status, total, created_at)
  VALUES ('o7', 'a0000000-0000-0000-0000-000000000007', 'COLLECTED', 3000, now() - interval '25 days');

  -- 1. defaults: OFF, nothing paid
  SELECT * INTO s FROM public.arcade_settings WHERE id;
  PERFORM pg_temp.expect(NOT s.contest_coins_on, 'coin prizes are OFF by default');
  PERFORM pg_temp.expect(s.contest_coins_schedule = '{300,250,200,100,100,100,100}'::integer[] AND s.contest_coins_cap = 1150, 'default schedule and cap');
  PERFORM public.finalize_arcade_contests();
  PERFORM pg_temp.expect((SELECT count(*) FROM public.arcade_contest_winners WHERE contest_id = cB) = 3, 'top 3 still win food');
  PERFORM pg_temp.expect((SELECT count(*) FROM public.arcade_contest_coin_awards) = 0, 'switch off: no coins paid');
  PERFORM pg_temp.expect((SELECT SUM(COALESCE(points, 0)) FROM profiles) = 0, 'switch off: nobody got points');

  -- 2. the plan (no money moves): qualifies = score, collected order inside the contest, normal account, one per phone
  SELECT count(*) INTO n FROM public.arcade_contest_coin_plan(cB);
  PERFORM pg_temp.expect(n = 7, 'seven places are planned');
  PERFORM pg_temp.expect((SELECT string_agg(place || ':' || right(user_id::text, 2) || ':' || coins, ' ' ORDER BY place) FROM public.arcade_contest_coin_plan(cB))
    = '4:04:300 5:08:250 6:10:200 7:11:100 8:12:100 9:13:100 10:14:100',
    'plan skips no-order p5, staff p6, old-order p7, same-phone p9, and stops after the schedule');

  -- 3. turn on, then a contest that ends later pays automatically; paying twice pays once
  PERFORM pg_temp.as_user(adm);
  PERFORM public.admin_set_contest_coin_prizes(true, '{300,250,200,100,100,100,100}'::integer[], 1150);
  PERFORM pg_temp.expect((public.admin_get_contest_coin_prizes()->>'on')::boolean, 'the switch can be turned on');
  r := public.admin_preview_contest_coin_prizes(cB);
  PERFORM pg_temp.expect(NOT (r->>'paid')::boolean AND jsonb_array_length(r->'rows') = 7 AND (r->'rows'->0->>'name') = 'Player4' AND (r->'rows'->0->>'coins')::int = 300, 'preview shows the plan with first names only');
  PERFORM public.arcade_pay_contest_coins(cB);
  PERFORM public.arcade_pay_contest_coins(cB);
  PERFORM pg_temp.expect((SELECT count(*) FROM public.arcade_contest_coin_awards WHERE contest_id = cB) = 7, 'seven awards, even when run twice');
  PERFORM pg_temp.expect(pg_temp.pts('a0000000-0000-0000-0000-000000000004') = 300 AND pg_temp.pts('a0000000-0000-0000-0000-000000000008') = 250, 'coins land in the balance once');
  PERFORM pg_temp.expect(pg_temp.pts('a0000000-0000-0000-0000-000000000005') = 0 AND pg_temp.pts('a0000000-0000-0000-0000-000000000015') = 0, 'non-qualifiers get nothing');
  PERFORM pg_temp.expect((SELECT SUM(points) FROM engagement_points_log WHERE source = 'arcade_contest') = 1150, 'every payment is in the points log');
  PERFORM pg_temp.expect((public.admin_preview_contest_coin_prizes(cB)->>'paid')::boolean, 'preview says paid afterwards');

  -- 4. the hard cap: the schedule can never be saved over the cap, and paying stops before the cap
  PERFORM pg_temp.expect_error($q$SELECT public.admin_set_contest_coin_prizes(true, '{300,250}'::integer[], 400)$q$, 'the schedule adds up to 550 coins, which is over the cap of 400');
  PERFORM pg_temp.expect_error($q$SELECT public.admin_set_contest_coin_prizes(true, '{-5}'::integer[], 400)$q$, 'coins per place cannot be negative');
  UPDATE public.arcade_settings SET contest_coins_schedule = '{300,250}', contest_coins_cap = 400 WHERE id;   -- bypass the check on purpose
  PERFORM pg_temp.expect((SELECT count(*) FROM public.arcade_contest_coin_plan(cB)) = 1, 'a plan that would cross the cap stops before it');
  UPDATE public.arcade_settings SET contest_coins_schedule = '{300,250,200,100,100,100,100}', contest_coins_cap = 1150 WHERE id;

  -- 5. finalizing a contest with the switch on pays inside the normal month-end step
  UPDATE public.arcade_settings SET contest_coins_on = true WHERE id;
  DELETE FROM public.arcade_contest_coin_awards;
  UPDATE profiles SET points = 0;
  UPDATE public.arcade_contests SET finalized_at = NULL WHERE id = cB;
  PERFORM public.finalize_arcade_contests();
  PERFORM pg_temp.expect((SELECT count(*) FROM public.arcade_contest_coin_awards WHERE contest_id = cB) = 7, 'month-end step pays the extra places');
  PERFORM pg_temp.expect((SELECT finalized_at FROM public.arcade_contests WHERE id = cB) IS NOT NULL, 'contest is closed');

  -- 6. who can use the controls
  PERFORM pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
  PERFORM pg_temp.expect_error($q$SELECT public.admin_get_contest_coin_prizes()$q$, 'permission denied');
  PERFORM pg_temp.expect_error($q$SELECT public.admin_set_contest_coin_prizes(true, '{1}'::integer[], 10)$q$, 'permission denied');
  PERFORM pg_temp.expect_error($q$SELECT public.admin_preview_contest_coin_prizes(NULL)$q$, 'permission denied');
  PERFORM pg_temp.expect(NOT has_function_privilege('authenticated', 'public.arcade_pay_contest_coins(uuid)', 'execute'), 'players cannot pay coins');
  PERFORM pg_temp.expect(NOT has_function_privilege('authenticated', 'public.arcade_contest_coin_plan(uuid)', 'execute'), 'players cannot read the plan');
  PERFORM pg_temp.expect(NOT has_function_privilege('anon', 'public.admin_set_contest_coin_prizes(boolean, integer[], integer)', 'execute'), 'guests cannot change the prizes');
  PERFORM pg_temp.expect(NOT has_table_privilege('authenticated', 'public.arcade_contest_coin_awards', 'select'), 'awards are not readable from the browser');
END $$;

DO $$ BEGIN RAISE NOTICE 'PASS: contest coin prize assertions passed'; END $$;
ROLLBACK;
