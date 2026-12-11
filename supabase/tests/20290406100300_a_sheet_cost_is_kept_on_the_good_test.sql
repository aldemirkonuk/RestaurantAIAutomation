-- restaurant_inventory.stated_cost and record_stock_count, migration
-- a_sheet_cost_is_kept_on_the_good (ADR 0405, r112 onboarding-r112-3).
-- Self-asserting; run with `psql -v ON_ERROR_STOP=1 -f` on a database built
-- from supabase/migrations. Synthetic fixtures, one transaction, rolled back.
begin;
do $$ begin
  if current_setting('plpgsql.check_asserts') <> 'on' then raise exception 'plpgsql.check_asserts is off'; end if;
end $$;

create function pg_temp.u(s text) returns uuid language sql immutable as $$
  select ('5c057000-0000-4000-8000-' || lpad(s, 12, '0'))::uuid
$$;

do $$
declare
  r record;
  lot record;
  refused boolean;
begin
  insert into public.restaurants (id, name, slug, currency) values
    (pg_temp.u('1'), 'Sheet cost house', 'sheet-cost-house', 'EUR'),
    (pg_temp.u('2'), 'Sheet cost house, no money', 'sheet-cost-house-2', null);
  -- a: stated 12.50 EUR, never moved          -> first count books 12.50 manual final
  -- b: no stated cost                         -> no cost, as before
  -- c: stated in USD, the house keeps EUR     -> no cost
  -- d: stated, but received once already      -> no cost (not the first stock)
  -- e: stated, house with no money            -> no cost
  -- f: stated, counted 0 (agrees)             -> no movement, no lot
  for r in select x from unnest(array['a','b','c','d','e','f']) x loop
    insert into public.master_wine_library (id, wine_id, name, primary_type)
      values (pg_temp.u('1' || r.x), 'SC-TEST-' || upper(r.x), 'Sheet cost wine ' || upper(r.x), 'red');
  end loop;
  insert into public.restaurant_inventory (id, restaurant_id, master_wine_id, bottle_size_ml, stated_cost, stated_cost_currency) values
    (pg_temp.u('2a'), pg_temp.u('1'), pg_temp.u('1a'), 750, 12.50, 'EUR'),
    (pg_temp.u('2b'), pg_temp.u('1'), pg_temp.u('1b'), 750, null, null),
    (pg_temp.u('2c'), pg_temp.u('1'), pg_temp.u('1c'), 750, 9.00, 'USD'),
    (pg_temp.u('2d'), pg_temp.u('1'), pg_temp.u('1d'), 750, 7.00, 'EUR'),
    (pg_temp.u('2e'), pg_temp.u('2'), pg_temp.u('1e'), 750, 5.00, 'EUR'),
    (pg_temp.u('2f'), pg_temp.u('1'), pg_temp.u('1f'), 750, 4.00, 'EUR');

  -- d moved once before (a delivery with no cost), then drained to nothing.
  perform public.apply_stock_movement(p_inventory_id => pg_temp.u('2d'), p_stock_state => 'live', p_delta => 2,
    p_transaction_type => 'purchase', p_source => 'manual', p_idempotency_key => 'sc-test-d-in');
  perform public.apply_stock_movement(p_inventory_id => pg_temp.u('2d'), p_stock_state => 'live', p_delta => -2,
    p_transaction_type => 'reconciliation', p_source => 'manual', p_idempotency_key => 'sc-test-d-out');

  for r in select x from unnest(array['a','b','c','d','e']) x loop
    perform public.record_stock_count(pg_temp.u('2' || r.x), 6, 'sc-test-count-' || r.x);
  end loop;
  perform public.record_stock_count(pg_temp.u('2f'), 0, 'sc-test-count-f');

  -- a: the first stock carries the stated cost, said as a person's ('manual'), settled.
  select qty, unit_cost, cost_provenance::text as prov, cost_state::text as st into lot
    from public.inventory_lots where inventory_id = pg_temp.u('2a');
  assert lot.qty = 6 and lot.unit_cost = 12.50 and lot.prov = 'manual' and lot.st = 'final',
    format('a: first count should book 6 @ 12.50 manual final, got %s', row_to_json(lot));
  assert (select unit_cost from public.inventory_transactions where inventory_id = pg_temp.u('2a')) = 12.50,
    'a: the ledger row carries the stated cost';

  -- b, c, e: no stated cost in the house's money -> the lot is uncosted, as before this migration.
  for r in select x from unnest(array['b','c','e']) x loop
    select qty, unit_cost, cost_provenance::text as prov into lot
      from public.inventory_lots where inventory_id = pg_temp.u('2' || r.x);
    assert lot.qty = 6 and lot.unit_cost is null and lot.prov = 'estimated',
      format('%s: no cost should be booked, got %s', r.x, row_to_json(lot));
  end loop;

  -- d: the count surplus after an earlier movement never takes the stated cost.
  assert not exists (select 1 from public.inventory_lots where inventory_id = pg_temp.u('2d') and unit_cost is not null),
    'd: a good that moved before does not take its stated cost';
  assert (select sum(qty) from public.inventory_lots where inventory_id = pg_temp.u('2d')) = 6, 'd: stock is the count';

  -- f: an agreeing count of 0 moves nothing and books no lot.
  assert not exists (select 1 from public.inventory_lots where inventory_id = pg_temp.u('2f')), 'f: no lot';
  assert exists (select 1 from public.stock_counts where inventory_id = pg_temp.u('2f')), 'f: the count is still a record';

  -- a again: a second count that adds stock is a surplus, not the first stock.
  perform public.record_stock_count(pg_temp.u('2a'), 9, 'sc-test-count-a2');
  assert (select count(*) from public.inventory_lots where inventory_id = pg_temp.u('2a') and unit_cost is null) = 1,
    'a: the second surplus is uncosted';

  -- Replay of the first count returns the original and books nothing new.
  perform public.record_stock_count(pg_temp.u('2a'), 6, 'sc-test-count-a');
  assert (select count(*) from public.inventory_lots where inventory_id = pg_temp.u('2a')) = 2, 'a: a replay books nothing';

  -- The column's own rules.
  for r in select * from (values
      ('pair: cost without money', 'update public.restaurant_inventory set stated_cost = 3, stated_cost_currency = null where id = ''' || pg_temp.u('2b') || ''''),
      ('pair: money without cost', 'update public.restaurant_inventory set stated_cost = null, stated_cost_currency = ''EUR'' where id = ''' || pg_temp.u('2b') || ''''),
      ('zero cost', 'update public.restaurant_inventory set stated_cost = 0, stated_cost_currency = ''EUR'' where id = ''' || pg_temp.u('2b') || ''''),
      ('negative cost', 'update public.restaurant_inventory set stated_cost = -1, stated_cost_currency = ''EUR'' where id = ''' || pg_temp.u('2b') || ''''),
      ('lower-case money', 'update public.restaurant_inventory set stated_cost = 3, stated_cost_currency = ''eur'' where id = ''' || pg_temp.u('2b') || '''')
    ) v(label, stmt) loop
    refused := false;
    begin
      execute r.stmt;
    exception when check_violation then refused := true;
    end;
    assert refused, format('%s should be refused', r.label);
  end loop;
end $$;

rollback;
