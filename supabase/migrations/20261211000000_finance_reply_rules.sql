-- Finance reply, December 2026 (owner approved). Safe to run more than once.
--
-- Minimum order to use a reward, set per reward (one reward per order stays):
--   Free Cheese, Free Egg, FREE FRIES ... RM12
--   Ice BB ........................... RM15
--   Free Mushy2 ...................... RM20 (unchanged)
--   Free Kawan MONSTA platter ........ RM30 (unchanged; no longer "under review" after 31 Dec 2026)
-- The app and the database both read loyalty_prizes.min_order_cents, so no code change is needed.
-- Rank perks (Regular, Pro, Master, Ultimate) are NOT changed here; finance did not list them.
-- Applies to new claims only. The friend-referral minimum is separate and unchanged.

UPDATE public.loyalty_prizes SET min_order_cents = 1200 WHERE name IN ('Free Cheese', 'Free Egg', 'FREE FRIES');
UPDATE public.loyalty_prizes SET min_order_cents = 1500 WHERE name = 'Ice BB';
UPDATE public.loyalty_prizes SET min_order_cents = 2000 WHERE name = 'Free Mushy2';
UPDATE public.loyalty_prizes SET min_order_cents = 3000 WHERE name = 'Free Kawan MONSTA';
