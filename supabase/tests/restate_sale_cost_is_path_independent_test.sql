-- r114 invoices-r114-2 (DD-r113-34 b, DD-r114-35): the sale half of the #1395
-- identity, case (f). Σ restated sale cost + Σ remaining lot value = the
-- corrected landed total holds only if a sale's cost after any run of
-- corrections is what the LAST price makes of it, whatever came between:
--
--   P: after restate_sale_cost(order, u1) ... (order, uk), a sale first booked
--      at c0 for unit u0 costs round(c0 * uk / u0, 4), within 0.00005.
--
-- Written FIRST, before any fix (DD-r114-35). On origin/main b13c9091d it FAILS:
--   PF1 rule 1 (no parts) scales the CURRENT row, so a paper keyed 0.01 and
--       corrected back to 10.00 leaves a 1.2346 sale at 1.2000;
--   PF2 a correction to 0 (a free line, #2507) leaves the sale at 0.0000, and
--       both rules skip cost_at_sale = 0, so the correction back never reaches it;
--   PF3 rule 2 (parts) on the same run, across two acts, is the control: it
--       scales the head of the chain and holds.
-- r115 (invoices-r115-1) adds, and 20291212110000 makes all of them hold:
--   PF4 the #3130 same-stamp cycle: four parts rows restated 10 -> 0.01 -> 10
--       -> 15 inside ONE transaction read 1.8519 (on main the head inside a
--       stamp is left to the uuid, so 1.8000 for most of them);
--   PF5 a voided sale (quantity and volume 0, cost 0) with a chain stays 0;
--   PF0 one restatement of an untouched row is the old figure (1.2346 at 10
--       to 7 reads 0.8642): kept behaviour, passes on main too.
-- Self-asserting; synthetic; rolled back.

begin;

do $$
declare
  h uuid := 'a0114000-0000-4000-8000-000000000001';
  mw uuid := 'a0114000-0000-4000-8000-000000000101';
  inv uuid := 'a0114000-0000-4000-8000-000000000201';
  oa uuid := 'a0114000-0000-4000-8000-000000000301';
  s1 uuid := 'a0114000-0000-4000-8000-000000000401';
  s2 uuid := 'a0114000-0000-4000-8000-000000000402';
  s3 uuid := 'a0114000-0000-4000-8000-000000000403';
  inv2 uuid := 'a0114000-0000-4000-8000-000000000202';
  inv3 uuid := 'a0114000-0000-4000-8000-000000000203';
  s0 uuid := 'a0114000-0000-4000-8000-000000000410';
  sv uuid := 'a0114000-0000-4000-8000-000000000411';
  mw2 uuid := 'a0114000-0000-4000-8000-000000000102';
  mw3 uuid := 'a0114000-0000-4000-8000-000000000103';
  i int;
  c numeric;
  fails text := '';
begin
  insert into public.restaurants (id, name, slug) values (h, 'PF test house', 'pf-test-house');
  insert into public.master_wine_library (id, wine_id, name, primary_type) values
    (mw, 'PF-TEST-1', 'PF test wine', 'red'), (mw2, 'PF-TEST-2', 'PF test wine 2', 'red'),
    (mw3, 'PF-TEST-3', 'PF test wine 3', 'red');
  insert into public.restaurant_inventory (id, restaurant_id, master_wine_id, bottle_size_ml, pour_size_ml)
  values (inv, h, mw, 750, 150);

  -- s1, s2: rule 1 (no parts), booked at 10.00 a bottle.
  insert into public.wine_consumption_log
    (id, restaurant_id, inventory_id, wine_name, consumption_type, quantity, volume_ml, source,
     cost_at_sale, cost_basis, cost_unit_at_sale, cost_source_order_id, cost_parts)
  values
    (s1, h, inv, 'w', 'glass', 1, 150, 'pos', 1.2346, 'last_purchase_price', 10, oa, null),
    (s2, h, inv, 'w', 'glass', 1, 150, 'pos', 2.0000, 'last_purchase_price', 10, oa, null);
  -- s3: rule 2 (one part of this order), the same booking.
  insert into public.wine_consumption_log
    (id, restaurant_id, inventory_id, wine_name, consumption_type, quantity, volume_ml, source,
     cost_at_sale, cost_basis, cost_unit_at_sale, cost_source_order_id, cost_parts)
  values (s3, h, inv, 'w', 'glass', 1, 150, 'pos', 1.2346, 'invoice_lot_wac', 10, oa,
          jsonb_build_array(jsonb_build_object('order_id', oa::text, 'lot_id', 'lot-a', 'qty', 10, 'unit_cost', 10, 'invoiced', true)));

  -- PF1 / PF3: 10.00 -> 0.01 (a mis-keyed price) -> 10.00 (corrected).
  perform public.restate_sale_cost(h, inv, oa, 0.01);
  -- the rule-2 control needs a second act: rule 2 picks its base by stamp.
  update public.wine_consumption_cost_restatements set created_at = created_at - interval '1 minute'
   where consumption_id = s3;
  perform public.restate_sale_cost(h, inv, oa, 10);

  select cost_at_sale into c from public.wine_consumption_log where id = s1;
  if abs(c - 1.2346) > 0.00005 then
    fails := fails || format(' PF1: 1.2346 at 10.00, corrected 0.01 then back to 10.00, reads %s (want 1.2346);', c);
  end if;
  select cost_at_sale into c from public.wine_consumption_log where id = s3;
  if abs(c - 1.2346) > 0.00005 then
    fails := fails || format(' PF3: the parts row reads %s (want 1.2346);', c);
  end if;

  -- PF2: s2 corrected to a free line, then back to 10.00.
  perform public.restate_sale_cost(h, inv, oa, 0);
  perform public.restate_sale_cost(h, inv, oa, 10);
  select cost_at_sale into c from public.wine_consumption_log where id = s2;
  if abs(c - 2.0) > 0.00005 then
    fails := fails || format(' PF2: 2.0000 at 10.00, corrected to 0 then back to 10.00, reads %s (want 2.0000);', c);
  end if;

  -- PF4: the same-stamp cycle on four parts rows, all in this transaction.
  insert into public.restaurant_inventory (id, restaurant_id, master_wine_id, bottle_size_ml, pour_size_ml)
  values (inv2, h, mw2, 750, 150);
  insert into public.wine_consumption_log
    (restaurant_id, inventory_id, wine_name, consumption_type, quantity, volume_ml, source,
     cost_at_sale, cost_basis, cost_unit_at_sale, cost_source_order_id, cost_parts)
  select h, inv2, 'w', 'glass', 1, 150, 'pos', 1.2346, 'invoice_lot_wac', 10, oa,
         jsonb_build_array(jsonb_build_object('order_id', oa::text, 'lot_id', 'lot-b', 'qty', 10, 'unit_cost', 10, 'invoiced', true))
    from generate_series(1, 4);
  perform public.restate_sale_cost(h, inv2, oa, 0.01);
  perform public.restate_sale_cost(h, inv2, oa, 10);
  perform public.restate_sale_cost(h, inv2, oa, 15);
  select count(*) into i from public.wine_consumption_log
   where inventory_id = inv2 and abs(cost_at_sale - 1.8519) > 0.00005;
  if i > 0 then
    fails := fails || format(' PF4: %s of 4 parts rows restated 10, 0.01, 10, 15 in one transaction are off 1.8519;', i);
  end if;

  -- PF0 and PF5: one untouched row, one row that gets a chain and is then voided.
  insert into public.restaurant_inventory (id, restaurant_id, master_wine_id, bottle_size_ml, pour_size_ml)
  values (inv3, h, mw3, 750, 150);
  insert into public.wine_consumption_log
    (id, restaurant_id, inventory_id, wine_name, consumption_type, quantity, volume_ml, source,
     cost_at_sale, cost_basis, cost_unit_at_sale, cost_source_order_id, cost_parts)
  values
    (s0, h, inv3, 'w', 'glass', 1, 150, 'pos', 1.2346, 'last_purchase_price', 10, oa, null),
    (sv, h, inv3, 'w', 'glass', 1, 150, 'pos', 1.2346, 'last_purchase_price', 10, oa, null);
  perform public.restate_sale_cost(h, inv3, oa, 7);
  select cost_at_sale into c from public.wine_consumption_log where id = s0;
  if abs(c - 0.8642) > 0.00005 then
    fails := fails || format(' PF0: one restatement 10 -> 7 of 1.2346 reads %s (want 0.8642);', c);
  end if;
  -- the void pos-hub writes: no restatement event
  update public.wine_consumption_log set quantity = 0, volume_ml = 0, total_revenue = 0, cost_at_sale = 0
   where id = sv;
  perform public.restate_sale_cost(h, inv3, oa, 9);
  select cost_at_sale into c from public.wine_consumption_log where id = sv;
  if c <> 0 then
    fails := fails || format(' PF5: a voided sale with a chain was restated to %s (want 0);', c);
  end if;

  if fails <> '' then
    raise exception 'restate_sale_cost is not path independent:%', fails;
  end if;
end $$;

rollback;
