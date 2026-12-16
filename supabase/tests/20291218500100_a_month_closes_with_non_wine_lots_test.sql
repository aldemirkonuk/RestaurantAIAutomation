-- r113 invoices-r113-g1: a month closes while the house holds lots with no
-- master wine (food, beer, house items). NC1: the close returns ok with one
-- wine lot and one non-wine lot (4 at 2.50); two snapshot rows; the non-wine
-- row is valued 10.00 with unpriced_qty 0. NC2: two non-wine goods stay two
-- rows (the NULLS NOT DISTINCT key still holds inventory_id apart). Rolled back.

begin;

do $$
declare
  h uuid := 'a0113000-0000-4000-8000-000000000001';
  o1 uuid := 'a0113000-0000-4000-8000-000000000011';
  mw uuid := 'a0113000-0000-4000-8000-000000000101';
  invw uuid := 'a0113000-0000-4000-8000-000000000201';
  invf uuid := 'a0113000-0000-4000-8000-000000000202';
  invb uuid := 'a0113000-0000-4000-8000-000000000203';
  r jsonb;
  n int;
  c numeric;
  t numeric;
  q numeric;
begin
  insert into public.restaurants (id, name, slug, timezone) values
    (h, 'NC test house', 'nc-test-house', 'Europe/Istanbul');
  insert into public.users (user_id, email, name, restaurant_id, role) values
    (o1, 'nc-o1@example.test', 'o1', h, 'owner');
  insert into public.user_restaurant_access (user_id, restaurant_id, role, is_active) values
    (o1, h, 'owner', true);
  insert into public.master_wine_library (id, wine_id, name, primary_type) values
    (mw, 'NC-TEST-1', 'NC test wine', 'red');
  insert into public.restaurant_inventory (id, restaurant_id, master_wine_id, bottle_size_ml, pour_size_ml) values
    (invw, h, mw, 750, 150);
  insert into public.restaurant_inventory (id, restaurant_id, kind, uom, display_name, identity_provenance) values
    (invf, h, 'food', 'kg', 'NC olive oil', 'house_declared');
  insert into public.inventory_lots (restaurant_id, inventory_id, master_wine_id, qty, unit_cost) values
    (h, invw, mw, 3, 12.00),
    (h, invf, null, 4, 2.50);

  -- NC1: September closes; the non-wine lot snapshots beside the wine.
  r := public.close_cost_period(h, date '2026-09-01', o1);
  if (r->>'goods_counted')::int <> 2 then
    raise exception 'NC1: the close counts the wine and the food, got %', r;
  end if;
  select count(*) into n from public.period_stock_snapshots
   where restaurant_id = h and period_end = date '2026-09-30';
  if n <> 2 then raise exception 'NC1: two snapshot rows, got %', n; end if;
  select value, unpriced_qty, qty_bottles into c, t, q from public.period_stock_snapshots
   where restaurant_id = h and period_end = date '2026-09-30' and inventory_id = invf
     and master_wine_id is null;
  if c is distinct from 10.00 or t is distinct from 0 or q is distinct from 4 then
    raise exception 'NC1: the food row is 4 x 2.50 = 10.00 with nothing unpriced, got % % %', c, t, q;
  end if;
  select value into c from public.period_stock_snapshots
   where restaurant_id = h and period_end = date '2026-09-30' and inventory_id = invw;
  if c is distinct from 36.00 then raise exception 'NC1: the wine row is 3 x 12.00 = 36.00, got %', c; end if;

  -- NC2: a second non-wine good (a beer keg, unpriced) is its own row.
  insert into public.restaurant_inventory (id, restaurant_id, kind, uom, display_name, identity_provenance) values
    (invb, h, 'beer', 'keg', 'NC keg', 'house_declared');
  insert into public.inventory_lots (restaurant_id, inventory_id, master_wine_id, qty, unit_cost) values
    (h, invb, null, 2, null);
  r := public.close_cost_period(h, date '2026-10-01', o1);
  select count(*) into n from public.period_stock_snapshots
   where restaurant_id = h and period_end = date '2026-10-31' and master_wine_id is null;
  if n <> 2 then raise exception 'NC2: two non-wine goods stay two rows, got %', n; end if;
  select value, unpriced_qty into c, t from public.period_stock_snapshots
   where restaurant_id = h and period_end = date '2026-10-31' and inventory_id = invb;
  if c is not null or t <> 2 then
    raise exception 'NC2: an unpriced keg has an unknown value, never 0, and 2 unpriced, got % %', c, t;
  end if;
end $$;

select 'a_month_closes_with_non_wine_lots: all assertions passed' as result;

rollback;
