-- r111 invoices-r111-g1: I1 a closed month keeps its cost; I2 months sum to
-- the rows (also after reopen); I3 costed-after-close posts the full cost;
-- 23:59 edge, void, late insert, chained restate, snapshot, owner only, 42501.
-- The race is a two-session probe outside this file. Rolled back.

begin;

do $$
declare
  h uuid := 'a0112000-0000-4000-8000-000000000001';
  h2 uuid := 'a0112000-0000-4000-8000-000000000002';
  h3 uuid := 'a0112000-0000-4000-8000-000000000003';
  o1 uuid := 'a0112000-0000-4000-8000-000000000011';
  m1 uuid := 'a0112000-0000-4000-8000-000000000012';
  o2 uuid := 'a0112000-0000-4000-8000-000000000013';
  o3 uuid := 'a0112000-0000-4000-8000-000000000014';
  x1 uuid := 'a0112000-0000-4000-8000-000000000015'; -- owner of h2 by users, also owner of h by access
  x2 uuid := 'a0112000-0000-4000-8000-000000000016'; -- users says owner of h, access says manager
  x3 uuid := 'a0112000-0000-4000-8000-000000000017'; -- users says manager of h, access says owner
  x4 uuid := 'a0112000-0000-4000-8000-000000000018'; -- owner by access, but deactivated
  mw uuid := 'a0112000-0000-4000-8000-000000000101';
  mw2 uuid := 'a0112000-0000-4000-8000-000000000102';
  inv uuid := 'a0112000-0000-4000-8000-000000000201';
  invb uuid := 'a0112000-0000-4000-8000-000000000202';
  inv2 uuid := 'a0112000-0000-4000-8000-000000000203';
  oa uuid := 'a0112000-0000-4000-8000-000000000301';
  sa uuid := 'a0112000-0000-4000-8000-000000000401'; -- 10 Oct, 10.00, restated by paper
  sb uuid := 'a0112000-0000-4000-8000-000000000402'; -- 31 Oct 23:59 Istanbul: October
  sc uuid := 'a0112000-0000-4000-8000-000000000403'; -- 1 Nov 00:00:30 Istanbul (31 Oct UTC): November
  sd uuid := 'a0112000-0000-4000-8000-000000000404'; -- 20 Oct, no cost
  se uuid := 'a0112000-0000-4000-8000-000000000405'; -- 15 Oct, voided after close
  sf uuid := 'a0112000-0000-4000-8000-000000000406'; -- September, never closed
  sg uuid := 'a0112000-0000-4000-8000-000000000407'; -- 5 Oct, recorded after close
  r jsonb;
  n int;
  c numeric;
  t numeric;
  code text;
begin
  insert into public.restaurants (id, name, slug, timezone) values
    (h, 'CM test house', 'cm-test-house', 'Europe/Istanbul'),
    (h2, 'CM other house', 'cm-other-house', 'Europe/Istanbul'),
    (h3, 'CM no zone', 'cm-no-zone', null);
  insert into public.users (user_id, email, name, restaurant_id, role) values
    (o1, 'cm-o1@example.test', 'o1', h, 'owner'),
    (m1, 'cm-m1@example.test', 'm1', h, 'manager'),
    (o2, 'cm-o2@example.test', 'o2', h2, 'owner'),
    (o3, 'cm-o3@example.test', 'o3', h3, 'owner'),
    (x1, 'cm-x1@example.test', 'x1', h2, 'owner'),
    (x2, 'cm-x2@example.test', 'x2', h, 'owner'),
    (x3, 'cm-x3@example.test', 'x3', h, 'manager'),
    (x4, 'cm-x4@example.test', 'x4', h, 'owner');
  -- The house role lives in user_restaurant_access (ADR 0162/0164).
  insert into public.user_restaurant_access (user_id, restaurant_id, role, is_active) values
    (o1, h, 'owner', true), (m1, h, 'manager', true), (o2, h2, 'owner', true), (o3, h3, 'owner', true),
    (x1, h2, 'owner', true), (x1, h, 'owner', true), (x2, h, 'manager', true),
    (x3, h, 'owner', true), (x4, h, 'owner', false);
  insert into public.master_wine_library (id, wine_id, name, primary_type) values
    (mw, 'CM-TEST-1', 'CM test wine', 'red'), (mw2, 'CM-TEST-2', 'CM test wine 2', 'white');
  insert into public.restaurant_inventory (id, restaurant_id, master_wine_id, bottle_size_ml, pour_size_ml) values
    (inv, h, mw, 750, 150), (invb, h, mw2, 750, 150), (inv2, h2, mw, 750, 150);
  insert into public.inventory_lots (restaurant_id, inventory_id, master_wine_id, qty, unit_cost) values
    (h, inv, mw, 4, 12.50), (h, inv, mw, 2, null), (h, invb, mw2, 3, null);

  insert into public.wine_consumption_log
    (id, restaurant_id, inventory_id, wine_name, consumption_type, quantity, volume_ml, source,
     cost_at_sale, cost_unit_at_sale, cost_basis, cost_source_order_id, recorded_at)
  values
    (sa, h, inv, 'w', 'bottle', 1, 750, 'pos', 10, 10, 'last_purchase_price', oa, timestamptz '2026-10-10 12:00:00+00'),
    (sb, h, inv, 'w', 'bottle', 1, 750, 'pos', 5, null, null, null, timestamptz '2026-10-31 20:59:00+00'),
    (sc, h, inv, 'w', 'bottle', 1, 750, 'pos', 7, null, null, null, timestamptz '2026-10-31 21:00:30+00'),
    (sd, h, inv, 'w', 'bottle', 1, 750, 'pos', null, null, null, null, timestamptz '2026-10-20 12:00:00+00'),
    (se, h, inv, 'w', 'bottle', 1, 750, 'pos', 8, null, null, null, timestamptz '2026-10-15 12:00:00+00'),
    (sf, h, inv, 'w', 'bottle', 1, 750, 'pos', 3, null, null, null, timestamptz '2026-09-12 12:00:00+00');

  -- CP0: who may close, and when.
  begin perform public.close_cost_period(h, date '2026-10-01', m1); code := 'none';
  exception when others then code := sqlstate; end;
  if code <> '42501' then raise exception 'CP0: a manager cannot close, got %', code; end if;
  begin perform public.close_cost_period(h, date '2026-10-01', o2); code := 'none';
  exception when others then code := sqlstate; end;
  if code <> '42501' then raise exception 'CP0: another house''s owner cannot close, got %', code; end if;
  begin perform public.close_cost_period(h3, date '2026-10-01', o3); code := 'none';
  exception when others then code := sqlstate; end;
  if code <> '22023' then raise exception 'CP0: a house with no time zone cannot close, got %', code; end if;
  begin perform public.close_cost_period(h, (now() at time zone 'Europe/Istanbul')::date, o1); code := 'none';
  exception when others then code := sqlstate; end;
  if code <> '22023' then raise exception 'CP0: a month not yet over cannot close, got %', code; end if;

  -- CP0b: the house role is the access row, not public.users.role.
  begin perform public.cost_period_owner_check(h, x1); code := 'none';
  exception when others then code := sqlstate; end;
  if code <> 'none' then raise exception 'CP0b: an owner of a second house may close, got %', code; end if;
  begin perform public.cost_period_owner_check(h, x3); code := 'none';
  exception when others then code := sqlstate; end;
  if code <> 'none' then raise exception 'CP0b: the access row says owner, so x3 may close, got %', code; end if;
  begin perform public.cost_period_owner_check(h, x2); code := 'none';
  exception when others then code := sqlstate; end;
  if code <> '42501' then raise exception 'CP0b: the access row says manager, so x2 may not, got %', code; end if;
  begin perform public.cost_period_owner_check(h, x4); code := 'none';
  exception when others then code := sqlstate; end;
  if code <> '42501' then raise exception 'CP0b: a deactivated access row may not close, got %', code; end if;

  -- CP1: close October. 23:59 Istanbul is October; 00:00:30 is November.
  r := public.close_cost_period(h, date '2026-10-17', o1);
  if (r->>'sales_cost')::numeric <> 23 or (r->>'sales_uncosted')::int <> 1 then
    raise exception 'CP1: October at close is 10 + 5 + 8 = 23 with one uncosted sale, got %', r;
  end if;
  select value, unpriced_qty, qty_bottles into c, t, n from public.period_stock_snapshots
   where restaurant_id = h and period_end = date '2026-10-31' and inventory_id = inv;
  if c is distinct from 50.00 or t <> 2 or n <> 6 then
    raise exception 'CP1: snapshot values priced lots only (4 x 12.50) and counts 2 apart, got % % %', c, t, n;
  end if;
  select value into c from public.period_stock_snapshots
   where restaurant_id = h and period_end = date '2026-10-31' and inventory_id = invb;
  if c is not null then raise exception 'CP1: a good with no priced lot has an unknown value, never 0, got %', c; end if;

  -- Corrections after the close.
  r := public.restate_sale_cost(h, inv, oa, 12);                       -- sa 10 -> 12: +2
  update public.wine_consumption_log set cost_at_sale = 6 where id = sb; -- 23:59 edge: +1
  update public.wine_consumption_log set cost_at_sale = 9 where id = sc; -- November: none
  update public.wine_consumption_log set cost_at_sale = 4 where id = sd; -- I3: +4
  update public.wine_consumption_log
     set quantity = 0, volume_ml = 0, total_revenue = 0, cost_at_sale = 0 where id = se; -- void: -8
  r := public.restate_sale_cost(h, inv, oa, 15);                       -- sa 12 -> 15: +3
  insert into public.wine_consumption_log
    (id, restaurant_id, inventory_id, wine_name, consumption_type, quantity, volume_ml, source, cost_at_sale, recorded_at)
  values (sg, h, inv, 'w', 'bottle', 1, 750, 'pos', 2, timestamptz '2026-10-05 12:00:00+00'); -- +2
  insert into public.wine_consumption_log
    (restaurant_id, inventory_id, wine_name, consumption_type, quantity, volume_ml, source, cost_at_sale, recorded_at)
  values (h2, inv2, 'w', 'bottle', 1, 750, 'pos', 99, timestamptz '2026-10-05 12:00:00+00');

  select cost_at_sale into c from public.wine_consumption_log where id = sa;
  if c <> 15 then raise exception 'CP2: a chained restate lands on 15 (the row keeps its truth), got %', c; end if;
  if exists (select 1 from public.cost_adjustments where source_row_id = sc) then
    raise exception 'CP2: 00:00:30 Istanbul is November, open: no correction';
  end if;
  if exists (select 1 from public.cost_adjustments where restaurant_id = h2) then
    raise exception 'CP2: another house never gets a correction from this close';
  end if;
  select delta, reason into c, code from public.cost_adjustments where source_row_id = sd;
  if c is distinct from 4 or code is distinct from 'costed after close' then
    raise exception 'I3: a sale costed after close posts its full cost, got % %', c, code;
  end if;
  select delta, reason into c, code from public.cost_adjustments where source_row_id = se;
  if c is distinct from -8 or code is distinct from 'voided after close' then
    raise exception 'CP3: a void after close posts minus its cost, got % %', c, code;
  end if;
  select sum(delta) into c from public.cost_adjustments where source_row_id = sb;
  if c is distinct from 1 then raise exception 'CP3: 23:59 Istanbul is October, closed: +1, got %', c; end if;
  if exists (select 1 from public.cost_adjustments where restaurant_id = h
              and (posted_period_start <> date '2026-11-01' or source_period_start <> date '2026-10-01')) then
    raise exception 'CP3: every correction is from October, posted into November';
  end if;

  -- I1: October still reads 23.
  select cost_of_goods into c from public.cost_of_goods_by_month(h, date '2026-10-01', date '2026-10-01');
  if c <> 23 then raise exception 'I1: a closed month keeps its cost of goods, got %', c; end if;
  -- November carries 9 of its own and 6 corrections worth +4.
  select cost_of_goods, corrections into c, n from public.cost_of_goods_by_month(h, date '2026-11-01', date '2026-11-01');
  if c <> 13 or n <> 6 then raise exception 'CP4: November = 9 + 4 over 6 corrections, got % %', c, n; end if;
  -- I2: the months add up to the rows.
  select sum(cost_of_goods) into c from public.cost_of_goods_by_month(h, date '2026-09-01', date '2026-12-01');
  select sum(coalesce(cost_at_sale, 0)) into t from public.wine_consumption_log where restaurant_id = h;
  if abs(c - t) > 0.000001 or t <> 39 then raise exception 'I2: months % vs rows %', c, t; end if;

  -- CP5: close November, then reopen in order only.
  r := public.close_cost_period(h, date '2026-11-01', o1);
  select cost_of_goods into c from public.cost_of_goods_by_month(h, date '2026-11-01', date '2026-11-01');
  if c <> 13 then raise exception 'CP5: closing November keeps 13, got %', c; end if;
  begin perform public.reopen_cost_period(h, date '2026-10-01', o1); code := 'none';
  exception when others then code := sqlstate; end;
  if code <> '22023' then raise exception 'CP5: October cannot reopen while November is closed, got %', code; end if;
  begin perform public.reopen_cost_period(h, date '2026-11-01', m1); code := 'none';
  exception when others then code := sqlstate; end;
  if code <> '42501' then raise exception 'CP5: a manager cannot reopen, got %', code; end if;
  r := public.reopen_cost_period(h, date '2026-11-01', o1);
  r := public.reopen_cost_period(h, date '2026-10-01', o1);
  if (r->>'corrections_folded_back')::int <> 6 then
    raise exception 'CP5: reopening October folds its 6 corrections back, got %', r;
  end if;
  select sum(cost_of_goods) into c from public.cost_of_goods_by_month(h, date '2026-09-01', date '2026-12-01');
  if abs(c - 39) > 0.000001 then raise exception 'I2 after reopen: months % vs rows 39', c; end if;
  select cost_of_goods into c from public.cost_of_goods_by_month(h, date '2026-10-01', date '2026-10-01');
  if c <> 27 then raise exception 'CP5: reopened October reads its rows, 15 + 6 + 4 + 0 + 2 = 27, got %', c; end if;
  select count(*) into n from public.cost_period_events where restaurant_id = h;
  if n <> 4 then raise exception 'CP5: two closes and two reopens are audited, got %', n; end if;

  -- CP6: another house's item still raises 42501 in the restate.
  begin perform public.restate_sale_cost(h2, inv, oa, 1); code := 'none';
  exception when others then code := sqlstate; end;
  if code <> '42501' then raise exception 'CP6: another house''s row is 42501, got %', code; end if;
end $$;

rollback;
