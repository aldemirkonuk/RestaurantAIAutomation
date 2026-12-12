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
  c numeric;
  fails text := '';
begin
  insert into public.restaurants (id, name, slug) values (h, 'PF test house', 'pf-test-house');
  insert into public.master_wine_library (id, wine_id, name, primary_type) values (mw, 'PF-TEST-1', 'PF test wine', 'red');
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

  if fails <> '' then
    raise exception 'restate_sale_cost is not path independent:%', fails;
  end if;
end $$;

rollback;
