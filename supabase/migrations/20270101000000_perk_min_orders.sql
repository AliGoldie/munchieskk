-- Finance reply, January 2027 (owner relayed). Safe to run more than once.
-- Minimum order to use a rank perk: RM10, except the yearly platter (Ultimate): RM15.
-- Ordinary coin rewards are not changed. The app and the database both read
-- loyalty_prizes.min_order_cents, so no code change is needed.

UPDATE public.loyalty_prizes SET min_order_cents = 1000 WHERE perk_rank_order IS NOT NULL AND perk_period IS DISTINCT FROM 'year';
UPDATE public.loyalty_prizes SET min_order_cents = 1500 WHERE perk_rank_order IS NOT NULL AND perk_period = 'year';
