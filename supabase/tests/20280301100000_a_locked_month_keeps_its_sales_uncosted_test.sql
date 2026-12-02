-- r111 invoices-r111-4d: a sale on or before the house's lock date, by the
-- house's own day, is not costed by a paper checked later; a sale after it is;
-- no lock date costs every unpriced sale as before; a lock with a time zone
-- Postgres does not know is refused. Self-asserting; synthetic; rolled back.

begin;

do $$
declare
  h uuid := 'a0111000-0000-4000-8000-000000000001';
  h2 uuid := 'a0111000-0000-4000-8000-000000000002';
  inv uuid := 'a0111000-0000-4000-8000-000000000201';
  inv2 uuid := 'a0111000-0000-4000-8000-000000000202';
  oa uuid := 'a0111000-0000-4000-8000-000000000301';
  s1 uuid := 'a0111000-0000-4000-8000-000000000401'; -- 31 Oct 23:30 Istanbul: locked
  s2 uuid := 'a0111000-0000-4000-8000-000000000402'; -- 1 Nov 00:30 Istanbul (31 Oct UTC): open
  s3 uuid := 'a0111000-0000-4000-8000-000000000403'; -- September: locked
  s4 uuid := 'a0111000-0000-4000-8000-000000000404'; -- the unlocked house, September
  r jsonb;
  c numeric;
begin
  insert into public.restaurants (id, name, slug, timezone, costs_locked_through) values
    (h, 'LK test house', 'lk-test-house', 'Europe/Istanbul', date '2026-10-31'),
    (h2, 'LK open house', 'lk-open-house', 'Europe/Istanbul', null);
  insert into public.master_wine_library (id, wine_id, name, primary_type)
  values ('a0111000-0000-4000-8000-000000000101', 'LK-TEST-1', 'LK test wine', 'red');
  insert into public.restaurant_inventory (id, restaurant_id, master_wine_id, bottle_size_ml, pour_size_ml)
  values (inv, h, 'a0111000-0000-4000-8000-000000000101', 750, 150),
         (inv2, h2, 'a0111000-0000-4000-8000-000000000101', 750, 150);

  insert into public.wine_consumption_log
    (id, restaurant_id, inventory_id, wine_name, consumption_type, quantity, volume_ml, source,
     cost_at_sale, cost_share, recorded_at)
  values
    (s1, h, inv, 'w', 'glass', 1, 150, 'pos', null, 0.2, timestamptz '2026-10-31 20:30:00+00'),
    (s2, h, inv, 'w', 'glass', 1, 150, 'pos', null, 0.2, timestamptz '2026-10-31 21:30:00+00'),
    (s3, h, inv, 'w', 'bottle', 1, 750, 'pos', null, 1, timestamptz '2026-09-15 12:00:00+00'),
    (s4, h2, inv2, 'w', 'bottle', 1, 750, 'pos', null, 1, timestamptz '2026-09-15 12:00:00+00');

  -- LK1: only the sale after the lock, by Istanbul's day, is costed.
  r := public.cost_unpriced_sales(h, inv, oa, 8);
  if (r->>'rows_costed')::int <> 1 or (r->>'rows_locked')::int <> 2 or r->>'locked_through' <> '2026-10-31' then
    raise exception 'LK1: one costed, two left in the locked month, got %', r;
  end if;
  select cost_at_sale into c from public.wine_consumption_log where id = s2;
  if c is distinct from 1.6 then
    raise exception 'LK1: 1 Nov 00:30 Istanbul is after the lock (UTC would say 31 Oct): 0.2 x 8 = 1.60, got %', c;
  end if;
  select cost_at_sale into c from public.wine_consumption_log where id = s1;
  if c is not null then raise exception 'LK1: 31 Oct 23:30 Istanbul is in the locked month, got %', c; end if;
  select cost_at_sale into c from public.wine_consumption_log where id = s3;
  if c is not null then raise exception 'LK1: a September sale is in the locked month, got %', c; end if;

  -- LK2: no lock date costs every unpriced sale, however old, as before.
  r := public.cost_unpriced_sales(h2, inv2, oa, 8);
  if (r->>'rows_costed')::int <> 1 or (r->>'rows_locked')::int <> 0 or r ? 'locked_through' and r->'locked_through' <> 'null'::jsonb then
    raise exception 'LK2: no lock, the September sale is costed, got %', r;
  end if;

  -- LK3: moving the lock back opens the month: the next paper costs what it left.
  update public.restaurants set costs_locked_through = date '2026-08-31' where id = h;
  r := public.cost_unpriced_sales(h, inv, oa, 8);
  if (r->>'rows_costed')::int <> 2 or (r->>'rows_locked')::int <> 0 then
    raise exception 'LK3: an earlier lock frees October and September, got %', r;
  end if;

  -- LK4: a lock with a time zone Postgres does not know is refused, never read as UTC.
  update public.restaurants set costs_locked_through = date '2026-10-31', timezone = 'Mars/Olympus' where id = h2;
  insert into public.wine_consumption_log
    (restaurant_id, inventory_id, wine_name, consumption_type, quantity, volume_ml, source, cost_at_sale, cost_share)
  values (h2, inv2, 'w', 'bottle', 1, 750, 'pos', null, 1);
  begin
    perform public.cost_unpriced_sales(h2, inv2, oa, 8);
    raise exception 'LK4: an unknown time zone with a lock must be refused';
  exception when invalid_parameter_value then null;
  end;
end $$;

rollback;
