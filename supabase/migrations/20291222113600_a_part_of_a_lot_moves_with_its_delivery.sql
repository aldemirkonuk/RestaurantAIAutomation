-- Part of a lot moved to another shelf keeps its delivery, its age and its cost
-- state.
--
-- transfer_stock moves a whole lot in place, but moving part of one inserts a
-- new lot. That insert (20270303100000) named neither delivery_id, cost_state,
-- received_at nor cost_tax_basis, so the moved bottles
--   * were never settled: finalise_delivery_cost finds lots by delivery_id, and
--     a lot with none stays at its first price for good;
--   * went from 'final' back to the column default, 'provisional';
--   * became the newest stock (received_at = now()), so first-in-first-out drew
--     them last;
--   * lost what their cost states about tax.
-- The four are now copied from the source lot.
--
-- WHY A SECOND LOT OF ONE DELIVERY COUNTS NOTHING TWICE. Every reader of lots
-- by delivery works per lot or per bottle, and the two parts hold the source's
-- bottles between them:
--   * finalise_delivery_cost SETS a price on each lot of the delivery and
--     settles each lot's own draws (inventory_lot_draws.lot_id). A second call
--     finds each lot final at that price and skips it. The draws made before
--     the move stay on the source lot;
--   * stamp_delivery_cost_tax_basis sets a stamp;
--   * inventory_lot_invoice_cost_apart sums qty;
--   * what a delivery has booked (delivery-stock.service bookedSoFar) is read
--     from inventory_transactions.delivery_id, never from lots, and the two
--     transfer rows below still name no delivery and add up to 0.
--
-- Lots split before this migration are not repaired: their row does not say
-- which delivery they came from.
--
-- The body is 20270303100000's otherwise unchanged, and it keeps the
-- search_path that was set on the function since. CREATE OR REPLACE keeps its
-- grants (service_role only).

CREATE OR REPLACE FUNCTION public.transfer_stock(p_inventory_id uuid, p_from_location_id uuid, p_to_location_id uuid, p_qty integer, p_performed_by uuid DEFAULT NULL::uuid, p_reason text DEFAULT NULL::text) RETURNS void
    LANGUAGE plpgsql
    SET search_path = public, extensions, pg_temp
    AS $$
DECLARE
  v_restaurant uuid; v_wine uuid;
  v_src_before int; v_dst_before int; v_remaining int; v_move int;
  v_lot record; v_group uuid := gen_random_uuid();
BEGIN
  IF p_qty <= 0 THEN RAISE EXCEPTION 'transfer qty must be > 0'; END IF;
  IF p_from_location_id IS NOT DISTINCT FROM p_to_location_id THEN RETURN; END IF;

  SELECT restaurant_id, master_wine_id INTO v_restaurant, v_wine
    FROM restaurant_inventory WHERE id = p_inventory_id FOR UPDATE;
  IF v_restaurant IS NULL THEN RAISE EXCEPTION 'inventory % not found', p_inventory_id; END IF;

  SELECT COALESCE(SUM(qty),0) INTO v_src_before FROM inventory_lots
    WHERE inventory_id = p_inventory_id AND stock_state='live' AND location_id IS NOT DISTINCT FROM p_from_location_id;
  SELECT COALESCE(SUM(qty),0) INTO v_dst_before FROM inventory_lots
    WHERE inventory_id = p_inventory_id AND stock_state='live' AND location_id IS NOT DISTINCT FROM p_to_location_id;
  IF v_src_before < p_qty THEN
    RAISE EXCEPTION 'not enough stock at source location (% available, % requested)', v_src_before, p_qty;
  END IF;

  v_remaining := p_qty;
  FOR v_lot IN SELECT id, qty, unit_cost, cost_provenance, vintage, source_order_id,
                      delivery_id, cost_state, received_at, cost_tax_basis FROM inventory_lots
      WHERE inventory_id = p_inventory_id AND stock_state='live' AND qty > 0
        AND location_id IS NOT DISTINCT FROM p_from_location_id
      ORDER BY received_at ASC, created_at ASC LOOP
    EXIT WHEN v_remaining <= 0;
    v_move := LEAST(v_lot.qty, v_remaining);
    IF v_lot.qty <= v_move THEN
      -- a_used_up_lot_is_kept (R6): the same lot in a new place, keeping its
      -- id, received_at, delivery and cost_state.
      UPDATE inventory_lots SET location_id = p_to_location_id, updated_at = now() WHERE id = v_lot.id;
    ELSE
      -- Part of a lot: the part that moves is the same goods, so it keeps
      -- everything the source lot says about where, when and at what cost.
      UPDATE inventory_lots SET qty = qty - v_move, updated_at = now() WHERE id = v_lot.id;
      INSERT INTO inventory_lots (restaurant_id, inventory_id, master_wine_id, location_id, stock_state, qty, unit_cost, cost_provenance, vintage, source_order_id,
                                  delivery_id, cost_state, received_at, cost_tax_basis)
      VALUES (v_restaurant, p_inventory_id, v_wine, p_to_location_id, 'live', v_move, v_lot.unit_cost, v_lot.cost_provenance, v_lot.vintage, v_lot.source_order_id,
              v_lot.delivery_id, v_lot.cost_state, v_lot.received_at, v_lot.cost_tax_basis);
    END IF;
    v_remaining := v_remaining - v_move;
  END LOOP;

  -- Balanced ledger pair (location-scoped before/after satisfy the CHECK; total is unchanged).
  INSERT INTO inventory_transactions (restaurant_id, inventory_id, wine_id, transaction_type, source, quantity_change, quantity_before, quantity_after, stock_type, from_location_id, to_location_id, performed_by, performed_by_type, reason, metadata, transaction_date)
  VALUES
    (v_restaurant, p_inventory_id, v_wine, 'transfer', 'manual', -p_qty, v_src_before, v_src_before - p_qty, 'live', p_from_location_id, p_to_location_id, p_performed_by, CASE WHEN p_performed_by IS NOT NULL THEN 'user' ELSE 'system' END, COALESCE(p_reason,'location transfer'), jsonb_build_object('transfer_group', v_group, 'leg', 'out'), now()),
    (v_restaurant, p_inventory_id, v_wine, 'transfer', 'manual',  p_qty, v_dst_before, v_dst_before + p_qty, 'live', p_from_location_id, p_to_location_id, p_performed_by, CASE WHEN p_performed_by IS NOT NULL THEN 'user' ELSE 'system' END, COALESCE(p_reason,'location transfer'), jsonb_build_object('transfer_group', v_group, 'leg', 'in'), now());
END;
$$;

DO $$
DECLARE
  v_fn oid := to_regprocedure('public.transfer_stock(uuid,uuid,uuid,integer,uuid,text)');
BEGIN
  IF (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = 'transfer_stock') <> 1
     OR v_fn IS NULL THEN
    RAISE EXCEPTION 'expected exactly one public.transfer_stock, of 6 arguments';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_proc, unnest(proconfig) c WHERE oid = v_fn AND c LIKE 'search_path=%') THEN
    RAISE EXCEPTION 'public.transfer_stock lost its search_path';
  END IF;
  IF has_function_privilege('anon', v_fn, 'EXECUTE') OR has_function_privilege('authenticated', v_fn, 'EXECUTE') THEN
    RAISE EXCEPTION 'public.transfer_stock is executable by anon or authenticated';
  END IF;
END $$;
