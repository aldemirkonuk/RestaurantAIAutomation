-- r110 invoices-g3 (#2665) re-creates wine_consumption_log_cost_basis_check.
-- The last migration to set a CHECK wins, so it must list every word the other
-- invoices lines add: agreed_lot_wac (#2064) and ledger_lot_draw (#2476) as well
-- as its own costed_after_sale. A sale costed in any of the nine ways inserts.
-- Self-asserting; synthetic; rolled back.

begin;

do $$
declare
  h uuid := 'a0110000-0000-4000-8000-0000000009a1';
  inv uuid := 'a0110000-0000-4000-8000-0000000009a2';
  w text;
  n int := 0;
begin
  insert into public.restaurants (id, name, slug) values (h, 'CB test house', 'cb-test-house');
  insert into public.master_wine_library (id, wine_id, name, primary_type)
  values ('a0110000-0000-4000-8000-0000000009a3', 'CB-TEST-1', 'CB test wine', 'red');
  insert into public.restaurant_inventory (id, restaurant_id, master_wine_id, bottle_size_ml, pour_size_ml)
  values (inv, h, 'a0110000-0000-4000-8000-0000000009a3', 750, 150);

  foreach w in array array['invoice_lot_wac', 'invoice_lot_wac_partial', 'agreed_lot_wac',
                           'last_purchase_price', 'invoice_restated', 'pour_lot_wac',
                           'pour_lot_wac_partial', 'ledger_lot_draw', 'costed_after_sale'] loop
    begin
      insert into public.wine_consumption_log
        (restaurant_id, inventory_id, wine_name, consumption_type, quantity, volume_ml, source,
         cost_at_sale, cost_basis, cost_unit_at_sale)
      values (h, inv, 'w', 'bottle', 1, 750, 'pos', 5, w, 5);
      n := n + 1;
    exception when check_violation then
      raise exception 'CB1: a sale costed as % must insert, the cost_basis check refused it', w;
    end;
  end loop;

  if n <> 9 then
    raise exception 'CB2: nine words, nine inserts, got %', n;
  end if;
end $$;

rollback;
