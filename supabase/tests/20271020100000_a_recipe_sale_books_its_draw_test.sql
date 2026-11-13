-- A recipe sale books its draw (inventory r28 gap 1, slice 3; migration
-- 20271020100000_a_recipe_sale_books_its_draw.sql). W1-W9 are that file's
-- invariants.
--
-- Run against a database built from supabase/migrations. Everything it writes
-- is inside one transaction that is ROLLED BACK at the end. It prints one row
-- per case: id, ok, detail. Every "ok" must be true. Without the migration the
-- first parity case errors (no recipe_draw_route), which is the control.
--
-- The three PARITY tables below are also read by
-- apps/api-gateway/src/pos-hub/recipe-draw.parity.spec.ts, which feeds the
-- same rows to route(), settle() and unsettle() in recipe-draw.ts. Keep one
-- row per line between the begin and end markers, in the form shown.

begin;

create temp table _t (id text primary key, ok boolean, detail text) on commit drop;

-- ---------------------------------------------------------------------------
-- PARITY: route (base unit, uom, bottle ml) -> via, base_per_unit, or wait
-- ---------------------------------------------------------------------------
create temp table _route (id text, base text, uom text, bottle_ml integer, via text, bpu bigint, wait text) on commit drop;
insert into _route values
-- parity:route:begin
  ('R01', 'ml10', 'ml', null, 'book', 10, null),
  ('R02', 'ml10', 'l', null, 'book', 10000, null),
  ('R03', 'ml10', 'bottle', 700, 'pour', 10, null),
  ('R04', 'ml10', 'keg', 30000, 'pour', 10, null),
  ('R05', 'ml10', 'bottle', null, null, null, 'no_container_size'),
  ('R06', 'ml10', 'bottle', 0, null, null, 'no_container_size'),
  ('R07', 'ml10', 'g', null, null, null, 'measure_mismatch'),
  ('R08', 'ml10', 'case', 750, null, null, 'measure_mismatch'),
  ('R09', 'mg', 'mg', null, 'book', 1, null),
  ('R10', 'mg', 'g', null, 'book', 1000, null),
  ('R11', 'mg', 'kg', null, 'book', 1000000, null),
  ('R12', 'mg', 'ml', null, null, null, 'measure_mismatch'),
  ('R13', 'mg', 'each', null, null, null, 'measure_mismatch'),
  ('R14', 'each_milli', 'each', null, 'book', 1000, null),
  ('R15', 'each_milli', 'bottle', 700, 'book', 1000, null),
  ('R16', 'each_milli', 'case', null, 'book', 1000, null),
  ('R17', 'each_milli', 'shot', null, 'book', 1000, null),
  ('R18', 'each_milli', 'g', null, null, null, 'measure_mismatch'),
  ('R19', 'ml10', null, null, null, null, 'no_unit'),
  ('R20', 'mg', '', null, null, null, 'no_unit');
-- parity:route:end

insert into _t
select 'P-route', bool_and(r.via is not distinct from x.via and r.bpu is not distinct from x.base_per_unit
                           and r.wait is not distinct from x.wait),
       coalesce(string_agg(r.id, ',') filter (where not (r.via is not distinct from x.via
              and r.bpu is not distinct from x.base_per_unit and r.wait is not distinct from x.wait)), 'all match')
  from _route r cross join lateral public.recipe_draw_route(r.base, r.uom, r.bottle_ml) x;

-- ---------------------------------------------------------------------------
-- PARITY: settle and unsettle (exact micro, base per unit, carry in) -> units, carry out
-- ---------------------------------------------------------------------------
create temp table _settle (id text, exact bigint, bpu bigint, carry_in bigint, units bigint, carry_out bigint) on commit drop;
insert into _settle values
-- parity:settle:begin
  ('S01', 7500000000, 1000, 0, 7, 500000000),
  ('S02', 7500000000, 1000, 500000000, 8, 0),
  ('S03', 400000000, 1000, 0, 0, 400000000),
  ('S04', 400000000, 1000, 800000000, 1, 200000000),
  ('S05', 450000000, 10, 0, 45, 0),
  ('S06', 0, 10, 3000000, 0, 3000000),
  ('S07', 1000000, 10, 9000000, 1, 0),
  ('S08', 1500000000, 1000, 0, 1, 500000000),
  ('S09', 12500000000000, 1000000, 999999999999, 13, 499999999999),
  ('S10', 1, 1, 0, 0, 1);
-- parity:settle:end

create temp table _unsettle (id text, exact bigint, bpu bigint, carry_in bigint, units bigint, carry_out bigint) on commit drop;
insert into _unsettle values
-- parity:unsettle:begin
  ('U01', 7500000000, 1000, 500000000, 7, 0),
  ('U02', 7500000000, 1000, 0, 8, 500000000),
  ('U03', 400000000, 1000, 400000000, 0, 0),
  ('U04', 400000000, 1000, 900000000, 0, 500000000),
  ('U05', 450000000, 10, 0, 45, 0),
  ('U06', 0, 10, 3000000, 0, 3000000),
  ('U07', 1500000000, 1000, 500000000, 1, 0),
  ('U08', 1000000, 10, 0, 1, 9000000),
  ('U09', 12500000000000, 1000000, 499999999999, 13, 999999999999);
-- parity:unsettle:end

insert into _t
select 'P-settle', bool_and(x.units = s.units and x.carry_out = s.carry_out),
       coalesce(string_agg(s.id, ',') filter (where not (x.units = s.units and x.carry_out = s.carry_out)), 'all match')
  from _settle s cross join lateral public.recipe_draw_settle(s.exact, s.bpu, s.carry_in) x;
insert into _t
select 'P-unsettle', bool_and(x.units = s.units and x.carry_out = s.carry_out),
       coalesce(string_agg(s.id, ',') filter (where not (x.units = s.units and x.carry_out = s.carry_out)), 'all match')
  from _unsettle s cross join lateral public.recipe_draw_unsettle(s.exact, s.bpu, s.carry_in) x;

-- ---------------------------------------------------------------------------
-- Fixture: two houses; goods kept in bottles, grams, eaches and ml
-- ---------------------------------------------------------------------------
create function pg_temp.good(p_id uuid, p_house uuid, p_name text, p_kind text, p_uom text, p_bottle integer)
returns void language sql as $$
  insert into public.restaurant_inventory
    (id, restaurant_id, kind, uom, display_name, identity_provenance, bottle_size_ml)
  values (p_id, p_house, p_kind, p_uom, p_name, 'house_declared', p_bottle)
$$;
create function pg_temp.lot(p_item uuid, p_qty integer, p_open integer, p_days integer)
returns void language sql as $$
  insert into public.inventory_lots (restaurant_id, inventory_id, master_wine_id, qty, open_bottle_ml, received_at)
  select ri.restaurant_id, ri.id, ri.master_wine_id, p_qty, p_open, now() - make_interval(days => p_days)
    from public.restaurant_inventory ri where ri.id = p_item
$$;
create function pg_temp.qty(p uuid) returns bigint language sql as $$
  select coalesce(sum(qty), 0) from public.inventory_lots where inventory_id = p and stock_state = 'live'
$$;
create function pg_temp.open_ml(p uuid) returns bigint language sql as $$
  select coalesce(sum(open_bottle_ml), 0) from public.inventory_lots where inventory_id = p and stock_state = 'live'
$$;
create function pg_temp.carry(p uuid) returns bigint language sql as $$
  select coalesce(sum(carry_micro), 0) from public.recipe_draw_carry where inventory_id = p
$$;
create function pg_temp.d(p_item uuid, p_via text, p_base text, p_bpu text, p_exact text) returns jsonb
language sql as $$
  select jsonb_build_object('inventory_id', p_item, 'via', p_via, 'base_unit', p_base,
                            'base_per_unit', p_bpu, 'exact_micro', p_exact)
$$;
create function pg_temp.draw(p_key text, p_draws jsonb) returns jsonb language sql as $$
  select public.record_recipe_draw('d3a00000-0000-4000-8000-000000000001', p_key,
    'd3a00000-0000-4000-8000-0000000000f1', null, p_draws, now() - interval '1 hour', null)
$$;
create function pg_temp.void(p_key text) returns jsonb language sql as $$
  select public.reverse_recipe_draw('d3a00000-0000-4000-8000-000000000001', p_key, null, null)
$$;

do $$
declare
  h uuid := 'd3a00000-0000-4000-8000-000000000001';
  h2 uuid := 'd3a00000-0000-4000-8000-000000000002';
begin
  insert into public.restaurants (id, name, slug) values
    (h, 'Draw test house', 'draw-test-house'), (h2, 'Other test house', 'draw-test-other');
  perform pg_temp.good('d3a00000-0000-4000-8000-000000000101', h, 'Gin', 'spirit', 'bottle', 700);
  perform pg_temp.good('d3a00000-0000-4000-8000-000000000102', h, 'Salt', 'food', 'g', null);
  perform pg_temp.good('d3a00000-0000-4000-8000-000000000103', h, 'Lemon', 'food', 'each', null);
  perform pg_temp.good('d3a00000-0000-4000-8000-000000000104', h, 'Syrup', 'food', 'ml', null);
  perform pg_temp.good('d3a00000-0000-4000-8000-000000000105', h, 'Vermouth', 'spirit', 'bottle', null);
  perform pg_temp.good('d3a00000-0000-4000-8000-000000000106', h, 'Old bitters', 'spirit', 'ml', null);
  perform pg_temp.good('d3a00000-0000-4000-8000-000000000107', h2, 'Their gin', 'spirit', 'bottle', 700);
  update public.restaurant_inventory set deleted_at = now() where id = 'd3a00000-0000-4000-8000-000000000106';
  perform pg_temp.lot('d3a00000-0000-4000-8000-000000000101', 2, 0, 5);
  perform pg_temp.lot('d3a00000-0000-4000-8000-000000000102', 1000, 0, 5);
  perform pg_temp.lot('d3a00000-0000-4000-8000-000000000103', 20, 0, 5);
  perform pg_temp.lot('d3a00000-0000-4000-8000-000000000104', 5000, 0, 5);
  perform pg_temp.lot('d3a00000-0000-4000-8000-000000000107', 3, 0, 5);
end $$;

-- ---------------------------------------------------------------------------
-- Sales
-- ---------------------------------------------------------------------------

-- D1: 7.5 g of salt books 7 g and carries half a gram; the ledger row carries the sale's key.
do $$ declare r jsonb; begin
  r := pg_temp.draw('sale-1', jsonb_build_array(
         pg_temp.d('d3a00000-0000-4000-8000-000000000102', 'book', 'mg', '1000', '7500000000')));
  insert into _t select 'D1',
    r ->> 'status' = 'booked'
    and pg_temp.qty('d3a00000-0000-4000-8000-000000000102') = 993
    and pg_temp.carry('d3a00000-0000-4000-8000-000000000102') = 500000000
    and exists (select 1 from public.inventory_transactions t
                 where t.idempotency_key = 'sale-1:r:d3a00000-0000-4000-8000-000000000102:book'
                   and t.quantity_change = -7 and t.transaction_type = 'sale'
                   and t.transaction_date < now() - interval '50 minutes'),
    r::text;
end $$;

-- D2 (W1): four more sales of 7.5 g book 8, 7, 8, 7. Five sales: 37 g booked, half a gram carried.
do $$ declare i int; begin
  for i in 2..5 loop
    perform pg_temp.draw('sale-' || i, jsonb_build_array(
      pg_temp.d('d3a00000-0000-4000-8000-000000000102', 'book', 'mg', '1000', '7500000000')));
  end loop;
  insert into _t select 'D2',
    pg_temp.qty('d3a00000-0000-4000-8000-000000000102') = 963
    and pg_temp.carry('d3a00000-0000-4000-8000-000000000102') = 500000000
    and (select string_agg(units::text, ',' order by sale_key) from public.recipe_draws
          where inventory_id = 'd3a00000-0000-4000-8000-000000000102') = '7,8,7,8,7',
    (select string_agg(units::text, ',' order by sale_key) from public.recipe_draws
      where inventory_id = 'd3a00000-0000-4000-8000-000000000102');
end $$;

-- D3 (W4): the same sale key again books nothing and moves no carry.
do $$ declare r jsonb; begin
  r := pg_temp.draw('sale-1', jsonb_build_array(
         pg_temp.d('d3a00000-0000-4000-8000-000000000102', 'book', 'mg', '1000', '7500000000')));
  insert into _t select 'D3',
    r ->> 'status' = 'replay'
    and pg_temp.qty('d3a00000-0000-4000-8000-000000000102') = 963
    and pg_temp.carry('d3a00000-0000-4000-8000-000000000102') = 500000000,
    r::text;
end $$;

-- D4: 45 ml of gin pours from the open container: one bottle opened, 655 ml left in it.
do $$ declare r jsonb; begin
  r := pg_temp.draw('sale-gin', jsonb_build_array(
         pg_temp.d('d3a00000-0000-4000-8000-000000000101', 'pour', 'ml10', '10', '450000000')));
  insert into _t select 'D4',
    r ->> 'status' = 'booked'
    and pg_temp.qty('d3a00000-0000-4000-8000-000000000101') = 1
    and pg_temp.open_ml('d3a00000-0000-4000-8000-000000000101') = 655
    and exists (select 1 from public.pour_events p
                 where p.idempotency_key = 'sale-gin:r:d3a00000-0000-4000-8000-000000000101:pour' and p.pour_ml = 45),
    r::text;
end $$;

-- D5 (W3): gin is there but 50 lemons are not, so the line takes nothing at all.
do $$ declare r jsonb; begin
  r := pg_temp.draw('sale-short', jsonb_build_array(
         pg_temp.d('d3a00000-0000-4000-8000-000000000101', 'pour', 'ml10', '10', '450000000'),
         pg_temp.d('d3a00000-0000-4000-8000-000000000103', 'book', 'each_milli', '1000', '50000000000')));
  insert into _t select 'D5',
    r ->> 'status' = 'short'
    and r -> 'short' -> 0 ->> 'inventory_id' = 'd3a00000-0000-4000-8000-000000000103'
    and (r -> 'short' -> 0 ->> 'need')::int = 50 and (r -> 'short' -> 0 ->> 'have')::int = 20
    and pg_temp.qty('d3a00000-0000-4000-8000-000000000101') = 1
    and pg_temp.open_ml('d3a00000-0000-4000-8000-000000000101') = 655
    and pg_temp.qty('d3a00000-0000-4000-8000-000000000103') = 20
    and not exists (select 1 from public.recipe_draws where sale_key = 'sale-short')
    and not exists (select 1 from public.recipe_draw_carry where inventory_id = 'd3a00000-0000-4000-8000-000000000103'),
    r::text;
end $$;

-- D6 (W3): a bottle with no size cannot be poured; the line waits and the gin is untouched.
do $$ declare r jsonb; begin
  r := pg_temp.draw('sale-nosize', jsonb_build_array(
         pg_temp.d('d3a00000-0000-4000-8000-000000000101', 'pour', 'ml10', '10', '450000000'),
         pg_temp.d('d3a00000-0000-4000-8000-000000000105', 'pour', 'ml10', '10', '300000000')));
  insert into _t select 'D6',
    r ->> 'status' = 'wait'
    and r -> 'waits' = jsonb_build_array(jsonb_build_object(
          'inventory_id', 'd3a00000-0000-4000-8000-000000000105', 'reason', 'no_container_size'))
    and pg_temp.open_ml('d3a00000-0000-4000-8000-000000000101') = 655
    and not exists (select 1 from public.recipe_draws where sale_key = 'sale-nosize'),
    r::text;
end $$;

-- D7 (W6): a plan made when salt was kept in mg does not book grams as mg.
do $$ declare r jsonb; begin
  r := pg_temp.draw('sale-changed', jsonb_build_array(
         pg_temp.d('d3a00000-0000-4000-8000-000000000102', 'book', 'mg', '1', '7500000000')));
  insert into _t select 'D7',
    r ->> 'status' = 'wait' and r -> 'waits' -> 0 ->> 'reason' = 'changed'
    and pg_temp.qty('d3a00000-0000-4000-8000-000000000102') = 963,
    r::text;
end $$;

-- D8: a good the house removed waits.
do $$ declare r jsonb; begin
  r := pg_temp.draw('sale-removed', jsonb_build_array(
         pg_temp.d('d3a00000-0000-4000-8000-000000000106', 'book', 'ml10', '10', '10000000')));
  insert into _t select 'D8', r ->> 'status' = 'wait' and r -> 'waits' -> 0 ->> 'reason' = 'removed', r::text;
end $$;

-- D9 (W5): another house's gin is refused 42501, and the line's own salt is not drawn either.
do $$ begin
  begin
    perform pg_temp.draw('sale-foreign', jsonb_build_array(
      pg_temp.d('d3a00000-0000-4000-8000-000000000102', 'book', 'mg', '1000', '1000000000'),
      pg_temp.d('d3a00000-0000-4000-8000-000000000107', 'pour', 'ml10', '10', '450000000')));
    insert into _t values ('D9', false, 'another house''s good was drawn');
  exception when sqlstate '42501' then
    insert into _t select 'D9',
      pg_temp.qty('d3a00000-0000-4000-8000-000000000102') = 963
      and pg_temp.qty('d3a00000-0000-4000-8000-000000000107') = 3
      and not exists (select 1 from public.recipe_draws where sale_key = 'sale-foreign'),
      'refused 42501';
  end;
end $$;

-- D10: a line that names one good twice, or sends its amount as a JSON number, is refused.
do $$ declare n int := 0; begin
  begin
    perform pg_temp.draw('sale-twice', jsonb_build_array(
      pg_temp.d('d3a00000-0000-4000-8000-000000000102', 'book', 'mg', '1000', '1000000000'),
      pg_temp.d('d3a00000-0000-4000-8000-000000000102', 'book', 'mg', '1000', '1000000000')));
  exception when sqlstate 'RDR00' then n := n + 1;
  end;
  begin
    perform pg_temp.draw('sale-number', jsonb_build_array(jsonb_build_object(
      'inventory_id', 'd3a00000-0000-4000-8000-000000000102', 'via', 'book', 'base_unit', 'mg',
      'base_per_unit', '1000', 'exact_micro', 1000000000)));
  exception when sqlstate 'RDR00' then n := n + 1;
  end;
  insert into _t select 'D10', n = 2 and pg_temp.qty('d3a00000-0000-4000-8000-000000000102') = 963, n || ' refused';
end $$;

-- D11: a dash under one ml books nothing yet and is carried.
do $$ declare r jsonb; begin
  r := pg_temp.draw('sale-dash', jsonb_build_array(
         pg_temp.d('d3a00000-0000-4000-8000-000000000104', 'book', 'ml10', '10', '5000000')));
  insert into _t select 'D11',
    r ->> 'status' = 'booked'
    and pg_temp.qty('d3a00000-0000-4000-8000-000000000104') = 5000
    and pg_temp.carry('d3a00000-0000-4000-8000-000000000104') = 5000000
    and (select units from public.recipe_draws where sale_key = 'sale-dash') = 0
    and not exists (select 1 from public.inventory_transactions
                     where inventory_id = 'd3a00000-0000-4000-8000-000000000104' and transaction_type = 'sale'),
    r::text;
end $$;

-- ---------------------------------------------------------------------------
-- Voids
-- ---------------------------------------------------------------------------

-- V1 (W7): voiding the gin pour puts the 45 ml back; the open bottle is whole again.
do $$ declare r jsonb; begin
  r := pg_temp.void('sale-gin');
  insert into _t select 'V1',
    r ->> 'status' = 'returned'
    and pg_temp.qty('d3a00000-0000-4000-8000-000000000101') = 2
    and pg_temp.open_ml('d3a00000-0000-4000-8000-000000000101') = 0
    and exists (select 1 from public.inventory_transactions t
                 where t.idempotency_key = 'sale-gin:r:d3a00000-0000-4000-8000-000000000101:pour:void'
                   and t.quantity_change = 1 and t.transaction_type = 'return')
    and (select units_returned from public.recipe_draws where sale_key = 'sale-gin') = 45,
    r::text;
end $$;

-- V2 (W4): the same void again gives back nothing.
do $$ declare r jsonb; begin
  r := pg_temp.void('sale-gin');
  insert into _t select 'V2',
    r ->> 'status' = 'replay' and pg_temp.qty('d3a00000-0000-4000-8000-000000000101') = 2,
    r::text;
end $$;

-- V3 (W8): a void of a sale that never booked gives back nothing.
do $$ declare r jsonb; begin
  r := pg_temp.void('sale-short');
  insert into _t select 'V3', r ->> 'status' = 'nothing_booked', r::text;
end $$;

-- V4 (W7, W1): sale-2 booked 8 g, but three sales of salt came after it. Its
-- void gives back 7 g, and booked plus carried still equals the standing draws.
do $$ declare r jsonb; begin
  r := pg_temp.void('sale-2');
  insert into _t select 'V4',
    r ->> 'status' = 'returned'
    and (select units_returned from public.recipe_draws where sale_key = 'sale-2') = 7
    and pg_temp.qty('d3a00000-0000-4000-8000-000000000102') = 970
    and (select (sum(units) - sum(coalesce(units_returned, 0))) * 1000000000
                + pg_temp.carry('d3a00000-0000-4000-8000-000000000102')
           = sum(exact_micro) filter (where voided_at is null)
           from public.recipe_draws where inventory_id = 'd3a00000-0000-4000-8000-000000000102'),
    r::text;
end $$;

-- V5 (W7): a lemon and a half, voided at once, gives back the one lemon and puts the carry back at 0.
do $$ declare r jsonb; v jsonb; begin
  r := pg_temp.draw('sale-lemon', jsonb_build_array(
         pg_temp.d('d3a00000-0000-4000-8000-000000000103', 'book', 'each_milli', '1000', '1500000000')));
  v := pg_temp.void('sale-lemon');
  insert into _t select 'V5',
    r ->> 'status' = 'booked' and v ->> 'status' = 'returned'
    and pg_temp.qty('d3a00000-0000-4000-8000-000000000103') = 20
    and pg_temp.carry('d3a00000-0000-4000-8000-000000000103') = 0
    and (select units = units_returned from public.recipe_draws where sale_key = 'sale-lemon'),
    r::text || ' / ' || v::text;
end $$;

-- W2: every carry is under one ledger unit of its good.
insert into _t
select 'W2', bool_and(c.carry_micro < x.base_per_unit * 1000000), count(*) || ' carry rows'
  from public.recipe_draw_carry c
  join public.restaurant_inventory ri on ri.id = c.inventory_id
  cross join lateral public.recipe_draw_route(c.base_unit, ri.uom, ri.bottle_size_ml) x;

-- C1: a record that does not add up cannot be written (CHECK recipe_draws_settled).
do $$ begin
  begin
    insert into public.recipe_draws (draw_key, sale_key, restaurant_id, inventory_id, via, base_unit, base_per_unit,
      exact_micro, carry_in, carry_out, units, version_id)
    values ('bad', 'bad', 'd3a00000-0000-4000-8000-000000000001', 'd3a00000-0000-4000-8000-000000000102',
      'book', 'mg', 1000, 7500000000, 0, 500000000, 8, gen_random_uuid());
    insert into _t values ('C1', false, 'a record booking 8 g for 7.5 g was written');
  exception when check_violation then
    insert into _t values ('C1', true, 'refused');
  end;
end $$;

-- C2: no client role can call the writer.
insert into _t
select 'C2',
  not has_function_privilege('anon', 'public.record_recipe_draw(uuid, text, uuid, uuid, jsonb, timestamptz, text)', 'execute')
  and not has_function_privilege('authenticated', 'public.reverse_recipe_draw(uuid, text, timestamptz, text)', 'execute')
  and not has_table_privilege('authenticated', 'public.recipe_draws', 'select'),
  'client grants';

select id, ok, detail from _t order by id;

rollback;
