-- A sale's kept cost says its tax basis (r114 inventory-3; migration
-- 20291002100000_a_sale_cost_says_its_tax_basis.sql), through the paper's own
-- stamp: a lot is stamped, 20271226100000's trigger copies it onto the order's
-- invoice settlement, and the sales costed on that order take it.
--
-- Run against a database built from supabase/migrations. Everything it writes
-- is ROLLED BACK. One row per test; raises if any is false. Without the
-- migration the first read of cost_tax_basis on wine_consumption_log errors
-- (no such column), which is the control.

begin;

-- The fixture names houses, goods and orders that do not exist, so the foreign
-- keys of these three tables are dropped here and come back with the rollback.
-- Every trigger and check stays on.
do $$ declare c record; begin
  for c in select conrelid::regclass as t, conname from pg_constraint where contype = 'f'
     and conrelid in ('public.inventory_lots'::regclass, 'public.inventory_lot_revaluations'::regclass, 'public.wine_consumption_log'::regclass)
  loop execute format('alter table %s drop constraint %I', c.t, c.conname); end loop;
end $$;

create temp table _t (id text primary key, ok boolean, detail text) on commit drop;
create temp table _fx (k text primary key, v uuid) on commit drop;

do $$
declare a uuid := gen_random_uuid(); b uuid := gen_random_uuid();
        gin uuid := gen_random_uuid(); bgin uuid := gen_random_uuid();
        o1 uuid := gen_random_uuid(); o2 uuid := gen_random_uuid(); o3 uuid := gen_random_uuid();
        l1 uuid := gen_random_uuid(); l2 uuid := gen_random_uuid(); l3 uuid := gen_random_uuid(); lb uuid := gen_random_uuid();
begin
  insert into _fx values ('a', a), ('b', b), ('gin', gin), ('bgin', bgin), ('o1', o1), ('o2', o2), ('o3', o3),
                         ('l1', l1), ('l2', l2), ('l3', l3), ('lb', lb);
  -- Three deliveries of the gin, each settled from its paper at the lot's cost.
  insert into public.inventory_lots (id, restaurant_id, inventory_id, unit_cost) values
    (l1, a, gin, 10), (l2, a, gin, 12), (l3, a, gin, 11), (lb, b, bgin, 10);
  insert into public.inventory_lot_revaluations (restaurant_id, lot_id, inventory_id, source_order_id, qty_at_revaluation, new_unit_cost, new_cost_provenance, created_at) values
    (a, l1, gin, o1, 1, 10, 'invoice', now() - interval '3 days'),
    (a, l2, gin, o2, 1, 12, 'invoice', now() - interval '2 days'),
    (a, l3, gin, o3, 1, 11, 'invoice', now() - interval '1 day'),
    -- house B settles the SAME order id on its own good: never this house's stamp
    (b, lb, bgin, o1, 1, 10, 'invoice', now() - interval '3 days');
end $$;

create or replace function pg_temp.fx(k text) returns uuid language sql as $$ select v from _fx where _fx.k = fx.k $$;
create or replace function pg_temp.part(o text, invoiced boolean) returns jsonb language sql as $$
  select jsonb_build_object('order_id', pg_temp.fx(o)::text, 'lot_id', null, 'qty', 1, 'unit_cost', 10, 'invoiced', invoiced) $$;

-- Sales, costed before any paper stated its tax basis.
insert into public.wine_consumption_log (id, consumption_type, volume_ml, restaurant_id, inventory_id, cost_at_sale, cost_basis, cost_parts, cost_source_order_id) values
  ('00000000-0000-4000-8000-000000000001', 'bottle', 750, pg_temp.fx('a'), pg_temp.fx('gin'), 10, 'invoice_lot_wac', jsonb_build_array(pg_temp.part('o1', true)), null),
  ('00000000-0000-4000-8000-000000000002', 'bottle', 750, pg_temp.fx('a'), pg_temp.fx('gin'), 11, 'pour_lot_wac', jsonb_build_array(pg_temp.part('o1', true), pg_temp.part('o2', true)), null),
  ('00000000-0000-4000-8000-000000000003', 'bottle', 750, pg_temp.fx('a'), pg_temp.fx('gin'), 11, 'invoice_lot_wac_partial', jsonb_build_array(pg_temp.part('o1', true), pg_temp.part('o3', false)), null),
  ('00000000-0000-4000-8000-000000000004', 'bottle', 750, pg_temp.fx('a'), pg_temp.fx('gin'), 10, 'agreed_lot_wac', jsonb_build_array(pg_temp.part('o1', true)), null),
  ('00000000-0000-4000-8000-000000000005', 'bottle', 750, pg_temp.fx('a'), pg_temp.fx('gin'), 0, 'invoice_lot_wac', jsonb_build_array(pg_temp.part('o1', true)), null),
  ('00000000-0000-4000-8000-000000000006', 'bottle', 750, pg_temp.fx('a'), pg_temp.fx('gin'), 12, 'invoice_restated', null, pg_temp.fx('o2')),
  ('00000000-0000-4000-8000-000000000007', 'bottle', 750, pg_temp.fx('b'), pg_temp.fx('bgin'), 10, 'invoice_lot_wac', jsonb_build_array(pg_temp.part('o1', true)), null),
  -- a paper word on the row, but its one part is not invoiced: still not stated
  ('00000000-0000-4000-8000-000000000008', 'bottle', 750, pg_temp.fx('a'), pg_temp.fx('gin'), 10, 'pour_lot_wac', jsonb_build_array(pg_temp.part('o1', false)), null);

create or replace function pg_temp.basis(n int) returns text language sql as $$
  select cost_tax_basis from public.wine_consumption_log where id = ('00000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid $$;

-- T1: nothing is stated before a paper says it.
insert into _t select 'T1', bool_and(cost_tax_basis is null), 'no stamp yet, every sale reads not stated'
  from public.wine_consumption_log;

-- The paper of order 1 says its cost is before tax: the lot is stamped, the
-- 20271226100000 trigger copies it onto o1's settlement, and the sales follow.
update public.inventory_lots set cost_tax_basis = 'net' where id = pg_temp.fx('l1');

-- T2: the lot-basis trigger ran: o1's settlement carries the stamp (house A only).
insert into _t select 'T2',
  (select cost_tax_basis from public.inventory_lot_revaluations where lot_id = pg_temp.fx('l1')) = 'net'
  and (select cost_tax_basis from public.inventory_lot_revaluations where lot_id = pg_temp.fx('lb')) is null,
  'lot stamp copied onto its own settlement only';

-- T3: a sale costed wholly on o1 takes net.
insert into _t select 'T3', pg_temp.basis(1) = 'net', coalesce(pg_temp.basis(1), 'null');

-- T4: a sale over o1 and o2 waits for o2's paper (not stated).
insert into _t select 'T4', pg_temp.basis(2) is null, coalesce(pg_temp.basis(2), 'null');

-- T5: a part not invoiced, a typed (agreed) cost and a void state nothing.
insert into _t select 'T5', pg_temp.basis(3) is null and pg_temp.basis(4) is null and pg_temp.basis(5) is null,
  concat_ws(',', pg_temp.basis(3), pg_temp.basis(4), pg_temp.basis(5));

-- T11: a part the paper has not reached states nothing, whatever the row's word.
insert into _t select 'T11', pg_temp.basis(8) is null, coalesce(pg_temp.basis(8), 'null');

-- T6: another house's sale on the same order id never takes this house's stamp.
insert into _t select 'T6', pg_temp.basis(7) is null, coalesce(pg_temp.basis(7), 'null');

-- o2's paper says WITH tax: the two-order sale is mixed (not stated); the
-- restated no-parts sale on o2 takes gross_cost.
update public.inventory_lots set cost_tax_basis = 'gross_cost' where id = pg_temp.fx('l2');
insert into _t select 'T7', pg_temp.basis(2) is null and pg_temp.basis(6) = 'gross_cost',
  concat_ws(',', coalesce(pg_temp.basis(2), 'null'), coalesce(pg_temp.basis(6), 'null'));

-- T8: o2's paper re-read as net: the mixed sale now agrees and states net.
update public.inventory_lot_revaluations set cost_tax_basis = 'net' where lot_id = pg_temp.fx('l2');
insert into _t select 'T8', pg_temp.basis(2) = 'net' and pg_temp.basis(6) = 'net',
  concat_ws(',', coalesce(pg_temp.basis(2), 'null'), coalesce(pg_temp.basis(6), 'null'));

-- T9: no writer sets it by hand, and a void of a stated sale clears it.
update public.wine_consumption_log set cost_tax_basis = 'gross_cost' where id = '00000000-0000-4000-8000-000000000001';
insert into _t select 'T9a', pg_temp.basis(1) = 'net', coalesce(pg_temp.basis(1), 'null');
update public.wine_consumption_log set cost_at_sale = 0 where id = '00000000-0000-4000-8000-000000000001';
insert into _t select 'T9b', pg_temp.basis(1) is null, coalesce(pg_temp.basis(1), 'null');

-- T10: a sale restated from a partial to a paper cost takes the basis then.
update public.wine_consumption_log
   set cost_basis = 'invoice_restated', cost_at_sale = 10, cost_parts = jsonb_build_array(pg_temp.part('o1', true))
 where id = '00000000-0000-4000-8000-000000000004';
insert into _t select 'T10', pg_temp.basis(4) = 'net', coalesce(pg_temp.basis(4), 'null');

-- r115 inventory-1. Here o1's paper settled 10 net, o2's 12 net; o3's 11 is unstamped.
insert into public.wine_consumption_log (id, consumption_type, volume_ml, restaurant_id, inventory_id, cost_at_sale, cost_unit_at_sale, cost_basis, cost_parts, cost_parts_capped, cost_source_order_id) values
  -- two bottles drawn at o1's settled cost, from the one lot they name
  ('00000000-0000-4000-8000-000000000009', 'bottle', 750, pg_temp.fx('a'), pg_temp.fx('gin'), 20, 10, 'ledger_lot_draw', null, false, pg_temp.fx('o1')),
  -- drawn at the estimate, before o1's paper: not the paper's figure
  ('00000000-0000-4000-8000-000000000010', 'bottle', 750, pg_temp.fx('a'), pg_temp.fx('gin'), 9.5, 9.5, 'ledger_lot_draw', null, false, pg_temp.fx('o1')),
  -- split across lots: names no order
  ('00000000-0000-4000-8000-000000000011', 'bottle', 750, pg_temp.fx('a'), pg_temp.fx('gin'), 22, 11, 'ledger_lot_draw', null, false, null),
  -- an average over more than 20 lots, naming only the first one drawn
  ('00000000-0000-4000-8000-000000000012', 'bottle', 750, pg_temp.fx('a'), pg_temp.fx('gin'), 10, 10, 'invoice_lot_wac', null, true, pg_temp.fx('o1')),
  -- drawn at o3's settled cost, whose paper has not said
  ('00000000-0000-4000-8000-000000000013', 'bottle', 750, pg_temp.fx('a'), pg_temp.fx('gin'), 11, 11, 'ledger_lot_draw', null, false, pg_temp.fx('o3'));

-- T12: a bottle priced from its ledger row at the paper's own cost states the paper's basis.
insert into _t select 'T12', pg_temp.basis(9) = 'net', coalesce(pg_temp.basis(9), 'null');
-- T13: an estimate's draw, a split draw and a capped average state nothing.
insert into _t select 'T13', pg_temp.basis(10) is null and pg_temp.basis(11) is null and pg_temp.basis(12) is null,
  concat_ws(',', coalesce(pg_temp.basis(10), 'null'), coalesce(pg_temp.basis(11), 'null'), coalesce(pg_temp.basis(12), 'null'));
-- T14: the draw waits for its paper's word and takes it when it comes.
insert into _t select 'T14a', pg_temp.basis(13) is null, coalesce(pg_temp.basis(13), 'null');
update public.inventory_lots set cost_tax_basis = 'gross_cost' where id = pg_temp.fx('l3');
insert into _t select 'T14b', pg_temp.basis(13) = 'gross_cost', coalesce(pg_temp.basis(13), 'null');

do $$
declare r record; bad int := 0;
begin
  for r in select * from _t order by id loop
    raise notice '% % %', r.id, case when r.ok then 'PASS' else 'FAIL' end, r.detail;
    if r.ok is not true then bad := bad + 1; end if;
  end loop;
  if bad > 0 then raise exception '% test(s) failed', bad; end if;
end $$;

rollback;
