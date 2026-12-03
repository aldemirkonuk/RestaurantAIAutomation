-- A locked month keeps its sales uncosted (r111 invoices-r111-4d, the period
-- bound r110 g3 named and did not build).
--
-- WHY. cost_unpriced_sales (20271230113000) costs EVERY unpriced sale of a good
-- when a paper for it is checked, however old the sale. A paper checked today
-- would then move the cost of goods of a month the owner has already closed
-- and handed to the accountant. The r110 brief bound it "as the restate path
-- does (DD-r102-15)", but no DD-r102-15 exists and restate_sale_cost has no
-- period bound either, and the schema has no period close.
--
-- WHAT (the session's call, r111). A lock date, as QuickBooks' closing date and
-- Xero's lock date work: restaurants.costs_locked_through (date, null = nothing
-- locked). cost_unpriced_sales leaves a sale whose day, in the house's own time
-- zone, is on or before the lock date, and returns how many it left
-- (rows_locked) and the date, so the caller can say so. Null keeps today's
-- behaviour exactly. A lock date with a time zone Postgres does not know is
-- refused (22023), never read as UTC.
--
-- Rejected:
--  - A fixed window (90 days, the last two calendar months): a number nobody
--    chose for this house; a month the owner closed early would still move.
--  - Bounding by the previous delivery's arrival: the r110 brief rejected
--    earliest-received for first-sealed, and arrival is not a period.
--  - Leaving it unbounded until month close (r111-g1): the brief asks for the
--    bound now, and g1 can write the lock date this column holds.
--
-- Not here: restate_sale_cost (a correction) does not read the lock yet. Whether
-- a correction in a locked month is skipped or posts as an adjustment in the
-- open month is r111-g1's month-close decision, so it is left to g1.

ALTER TABLE public.restaurants
  ADD COLUMN IF NOT EXISTS costs_locked_through date;
COMMENT ON COLUMN public.restaurants.costs_locked_through IS
  'The last day, in the house''s own time zone, whose sales a paper checked later no longer costs (cost_unpriced_sales). Null = nothing locked.';

CREATE OR REPLACE FUNCTION public.cost_unpriced_sales(
  p_restaurant_id uuid,
  p_inventory_id uuid,
  p_order_id uuid,
  p_unit_cost numeric,
  p_performed_by uuid DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
AS $$
DECLARE
  v_row record;
  v_new numeric(12,4);
  v_rows int := 0;
  v_cost numeric := 0;
  v_lock date;
  v_tz text;
  v_locked int := 0;
BEGIN
  IF p_unit_cost IS NULL OR p_unit_cost <= 0 THEN
    RAISE EXCEPTION 'cost_unpriced_sales: p_unit_cost must be above zero (an unknown cost costs nothing)'
      USING ERRCODE = '22023';
  END IF;
  IF p_order_id IS NULL THEN
    RAISE EXCEPTION 'cost_unpriced_sales: p_order_id is required; a cost names the paper it came from'
      USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.restaurant_inventory
                  WHERE id = p_inventory_id AND restaurant_id = p_restaurant_id) THEN
    RAISE EXCEPTION 'cost_unpriced_sales: item % is not this house''s', p_inventory_id
      USING ERRCODE = '42501';
  END IF;

  -- The house's lock date: a sale on or before it is in a closed month and is
  -- not costed here. Its day is read in the house's own time zone.
  SELECT costs_locked_through, timezone INTO v_lock, v_tz
    FROM public.restaurants WHERE id = p_restaurant_id;
  IF v_lock IS NOT NULL AND NOT EXISTS (SELECT 1 FROM pg_timezone_names WHERE name = v_tz) THEN
    RAISE EXCEPTION 'cost_unpriced_sales: the house''s time zone % is not one Postgres knows, so which day a sale fell on against the lock date % cannot be said; nothing was costed', v_tz, v_lock
      USING ERRCODE = '22023';
  END IF;
  IF v_lock IS NOT NULL THEN
    SELECT count(*) INTO v_locked
      FROM public.wine_consumption_log
     WHERE restaurant_id = p_restaurant_id
       AND inventory_id = p_inventory_id
       AND cost_at_sale IS NULL
       AND cost_share > 0
       AND NOT (coalesce(quantity, 0) = 0 AND coalesce(volume_ml, 0) = 0)
       AND (recorded_at AT TIME ZONE v_tz)::date <= v_lock;
  END IF;

  FOR v_row IN
    SELECT id, cost_share
      FROM public.wine_consumption_log
     WHERE restaurant_id = p_restaurant_id
       AND inventory_id = p_inventory_id
       AND cost_at_sale IS NULL
       AND cost_share > 0
       -- a voided line keeps quantity 0 and volume 0 (DD-r57): it sold nothing
       AND NOT (coalesce(quantity, 0) = 0 AND coalesce(volume_ml, 0) = 0)
       AND (v_lock IS NULL OR (recorded_at AT TIME ZONE v_tz)::date > v_lock)
     ORDER BY recorded_at, id
       FOR UPDATE
  LOOP
    v_new := round(v_row.cost_share * p_unit_cost, 4);
    -- Re-check under the lock: a seal that took the row first has costed it.
    UPDATE public.wine_consumption_log
       SET cost_at_sale = v_new,
           cost_unit_at_sale = p_unit_cost,
           cost_source_order_id = p_order_id,
           cost_basis = 'costed_after_sale'
     WHERE id = v_row.id
       AND cost_at_sale IS NULL;
    CONTINUE WHEN NOT FOUND;
    INSERT INTO public.wine_consumption_cost_restatements
      (restaurant_id, inventory_id, consumption_id, source_order_id,
       prior_cost_at_sale, prior_cost_basis, prior_unit_cost,
       new_cost_at_sale, new_unit_cost, performed_by)
    VALUES
      (p_restaurant_id, p_inventory_id, v_row.id, p_order_id,
       NULL, NULL, NULL, v_new, p_unit_cost, p_performed_by);
    v_rows := v_rows + 1;
    v_cost := v_cost + v_new;
  END LOOP;

  RETURN jsonb_build_object('rows_costed', v_rows, 'cost_added', v_cost,
                            'rows_locked', v_locked, 'locked_through', v_lock);
END;
$$;

COMMENT ON FUNCTION public.cost_unpriced_sales IS
  'After a verified paper, cost the sales of its good that sold with no cost: cost_at_sale = round(cost_share x p_unit_cost, 4), basis costed_after_sale, naming the order, with a restatement row whose prior is null. First seal wins; a costed row is never re-costed here. A sale on or before restaurants.costs_locked_through (house time zone) is left and counted in rows_locked. 42501 for another house''s item.';

REVOKE ALL ON FUNCTION public.cost_unpriced_sales(uuid, uuid, uuid, numeric, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cost_unpriced_sales(uuid, uuid, uuid, numeric, uuid) TO service_role;
