-- r113 invoices-r113-g1 (P1, r112 WALK F-1): a month could not close while the
-- house held any lot that is not a wine. inventory_lots.master_wine_id has been
-- nullable since 20260903171000 (ADR 0115: the house item is the ledger's key,
-- the wine link is an attribute), but period_stock_snapshots declared it NOT
-- NULL, so close_cost_period's snapshot insert died with 23502 on the first
-- food, beer or house-item lot and the whole close rolled back.
--
-- The column becomes nullable. The declared key is unchanged and is already
-- UNIQUE NULLS NOT DISTINCT (restaurant_id, period_end, inventory_id,
-- master_wine_id), so a non-wine good snapshots as one row per inventory_id.
--
-- Reader sweep (git grep period_stock_snapshots, origin/main b13c9091d): the
-- only writer is close_cost_period (GROUP BY keeps NULL as one group) and the
-- only readers are the pgtests; no view, function or gateway query joins the
-- table on master_wine_id, so no reader drops the non-wine rows.
--
-- Rejected: snapshot by inventory_id only (changes the declared key); skip
-- lots with no wine (closing stock value would understate).

ALTER TABLE public.period_stock_snapshots
  ALTER COLUMN master_wine_id DROP NOT NULL;

COMMENT ON COLUMN public.period_stock_snapshots.master_wine_id IS
  'The wine library link of the snapshotted good, copied from inventory_lots. '
  'NULL for every good that is not a wine (food, beer, house items); the good '
  'is inventory_id (ADR 0115).';
