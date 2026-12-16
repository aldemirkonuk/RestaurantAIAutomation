-- drinks_poured_vs_counted (r114 drinks-r114-1). Self-asserting, rolled back;
-- `psql -v ON_ERROR_STOP=1 -f` on a database built from supabase/migrations.
-- Movements go through apply_stock_movement / record_stock_count, then are
-- dated back; recipe draws are written as record_recipe_draw would leave them.

begin;
set local timezone = 'UTC';
do $$ begin
  if current_setting('plpgsql.check_asserts') <> 'on' then raise exception 'plpgsql.check_asserts is off'; end if;
end $$;

create function pg_temp.u(s text) returns uuid language sql immutable as $$
  select ('9c0d0000-0000-4000-8000-' || lpad(s, 12, '0'))::uuid
$$;
create function pg_temp.item(l text) returns uuid language sql immutable as $$
  select ('9c0d0000-0000-4000-8000-2' || substr(md5(l), 1, 11))::uuid
$$;
create function pg_temp.mv(l text, q int, ty text, src text, k text, ago interval, cost numeric default null)
returns void language plpgsql as $$
begin
  perform public.apply_stock_movement(pg_temp.item(l), 'live', q, ty, src, null, 'pvc test', cost, null, null,
    'pvc-test:' || k, case when cost is null then null else 'invoice' end, null, null, null, null, null,
    (select restaurant_id from public.restaurant_inventory where id = pg_temp.item(l)), now() - ago);
end $$;
create function pg_temp.cnt(l text, n int, k text, ago interval) returns void language plpgsql as $$
begin
  perform public.record_stock_count(pg_temp.item(l), n, 'pvc-test:' || k, 'live', 'mobile_count', 'reconciliation', null, 'pvc test');
  update public.stock_counts set counted_at = now() - ago where idempotency_key = 'pvc-test:' || k;
  update public.inventory_transactions set transaction_date = now() - ago where idempotency_key = 'pvc-test:' || k;
end $$;
-- A standing (or voided) recipe draw of `ml` ml, as record_recipe_draw leaves it.
create function pg_temp.draw(l text, drink text, ml int, k text, ago interval, via text default 'book', voided interval default null)
returns void language sql as $$
  insert into public.recipe_draws (draw_key, sale_key, restaurant_id, inventory_id, via, base_unit, base_per_unit,
    exact_micro, carry_in, carry_out, units, version_id, cocktail_id, occurred_at,
    voided_at, units_returned, void_carry_in, void_carry_out)
  select 'pvc:' || k, 'pvc-sale:' || k, ri.restaurant_id, ri.id, via, 'ml10', 10,
    ml::bigint * 10 * 1000000, 0, 0, ml, gen_random_uuid(), pg_temp.u(drink), now() - ago,
    now() - voided, case when voided is null then null else ml end,
    case when voided is null then null else 0 end, case when voided is null then null else 0 end
    from public.restaurant_inventory ri where ri.id = pg_temp.item(l)
$$;
create function pg_temp.good(rid uuid, l text) returns jsonb language sql as $$
  select g from jsonb_array_elements(public.drinks_poured_vs_counted(rid) -> 'goods') g
   where g ->> 'inventory_id' = pg_temp.item(l)::text
$$;

insert into public.restaurants (id, name, slug) values
  (pg_temp.u('1'), 'PVC test house A', 'pvc-test-house-a'),
  (pg_temp.u('2'), 'PVC test house B', 'pvc-test-house-b');
insert into public.restaurant_inventory (id, restaurant_id, kind, uom, bottle_size_ml, display_name, wine_name, identity_provenance, stock_live, is_active)
select pg_temp.item(l), pg_temp.u(h), k, uom, bml, n, n, 'house_declared', 0, true from (values
  ('gin',      '1', 'spirit', 'ml',     null::int, 'PVC gin'),
  ('vermouth', '1', 'spirit', 'bottle', 750,       'PVC vermouth'),
  ('rum',      '1', 'spirit', 'bottle', null,      'PVC rum'),
  ('campari',  '1', 'spirit', 'bottle', 700,       'PVC campari'),
  ('cognac',   '1', 'spirit', 'ml',     null,      'PVC cognac'),
  ('lime',     '1', 'food',   'ml',     null,      'PVC lime'),
  ('syrup',    '1', 'food',   'ml',     null,      'PVC syrup'),
  ('soda',     '1', 'food',   'ml',     null,      'PVC soda'),
  ('bitters',  '1', 'spirit', 'ml',     null,      'PVC bitters'),
  ('tonic',    '1', 'food',   'ml',     null,      'PVC tonic'),
  ('ginb',     '2', 'spirit', 'ml',     null,      'PVC gin B')
) v(l, h, k, uom, bml, n);

insert into public.cocktails (id, restaurant_id, name) values
  (pg_temp.u('11'), pg_temp.u('1'), 'PVC Negroni'),
  (pg_temp.u('12'), pg_temp.u('1'), 'PVC Old tonic'),
  (pg_temp.u('13'), pg_temp.u('1'), 'PVC Daiquiri'),
  (pg_temp.u('14'), pg_temp.u('1'), 'PVC Bitter shot'),
  (pg_temp.u('21'), pg_temp.u('2'), 'PVC Negroni B');
insert into public.dishes (id, restaurant_id, name, price) values (pg_temp.u('31'), pg_temp.u('1'), 'PVC float', 6);

do $$
declare l text;
begin
  perform public.save_recipe_version(pg_temp.u('1'), pg_temp.u('11'), null, 1, null, null, null, null,
    (select jsonb_agg(jsonb_build_object('role', 'stocked', 'inventoryId', pg_temp.item(x), 'label', x, 'qty', 10, 'unit', 'ml'))
       from unnest(array['gin', 'vermouth', 'campari', 'lime', 'syrup', 'soda']) x));
  perform public.save_recipe_version(pg_temp.u('1'), pg_temp.u('14'), null, 1, null, null, null, null,
    jsonb_build_array(jsonb_build_object('role', 'stocked', 'inventoryId', pg_temp.item('bitters'), 'label', 'bitters', 'qty', 5, 'unit', 'ml')));
  perform public.save_recipe_version(pg_temp.u('1'), pg_temp.u('12'), null, 1, null, null, null, null,
    jsonb_build_array(jsonb_build_object('role', 'stocked', 'inventoryId', pg_temp.item('tonic'), 'label', 'tonic', 'qty', 100, 'unit', 'ml')));
  perform public.save_recipe_version(pg_temp.u('1'), pg_temp.u('13'), null, 1, null, null, null, null,
    jsonb_build_array(jsonb_build_object('role', 'stocked', 'inventoryId', pg_temp.item('rum'), 'label', 'rum', 'qty', 50, 'unit', 'ml'),
                      jsonb_build_object('role', 'stocked', 'inventoryId', pg_temp.item('cognac'), 'label', 'cognac', 'qty', 10, 'unit', 'ml')));
  perform public.save_recipe_version(pg_temp.u('2'), pg_temp.u('21'), null, 1, null, null, null, null,
    jsonb_build_array(jsonb_build_object('role', 'stocked', 'inventoryId', pg_temp.item('ginb'), 'label', 'gin', 'qty', 30, 'unit', 'ml')));
  perform public.save_dish_recipe_version(pg_temp.u('1'), pg_temp.u('31'), null, 1, null, null, null,
    jsonb_build_array(jsonb_build_object('role', 'stocked', 'inventoryId', pg_temp.item('soda'), 'label', 'soda', 'qty', 200, 'unit', 'ml')));
  update public.cocktails set deleted_at = now() where id = pg_temp.u('12');

  -- gin: a sale before the first count, then the window, then a sale after the last.
  perform pg_temp.mv('gin', 3100, 'purchase', 'order', 'gin-in1', '25 days', 0.03);
  perform pg_temp.mv('gin', -100, 'sale', 'pos', 'gin-s0', '22 days');
  perform pg_temp.cnt('gin', 3000, 'gin-c1', '20 days');
  perform pg_temp.mv('gin', 1000, 'purchase', 'order', 'gin-in2', '15 days', 0.03);
  perform pg_temp.mv('gin', -400, 'sale', 'pos', 'gin-s1', '14 days');
  perform pg_temp.mv('gin', -400, 'sale', 'pos', 'gin-s2', '10 days');
  perform pg_temp.mv('gin', -400, 'sale', 'pos', 'gin-s3', '6 days');
  perform pg_temp.mv('gin', 100, 'return', 'pos', 'gin-v1', '5 days');
  perform pg_temp.mv('gin', -50, 'waste', 'manual', 'gin-w1', '4 days');
  perform pg_temp.mv('gin', -60, 'comp', 'pos', 'gin-p1', '4 days');
  perform pg_temp.mv('gin', -30, 'adjustment', 'manual', 'gin-a1', '3 days');
  perform pg_temp.cnt('gin', 2500, 'gin-c2', '2 days');
  perform pg_temp.mv('gin', -200, 'sale', 'pos', 'gin-s4', '1 day');
  perform pg_temp.draw('gin', '11', 900, 'g1', '10 days');
  perform pg_temp.draw('gin', '11', 300, 'g2', '8 days', 'book', '5 days');   -- voided inside the window
  perform pg_temp.draw('gin', '11', 120, 'g3', '6 days', 'book', '0 days');   -- voided after the last count
  perform pg_temp.draw('gin', '11', 200, 'g4', '1 day');                      -- after the last count

  -- Every other good: two good counts, so only its own reason withholds it.
  foreach l in array array['vermouth', 'rum', 'cognac', 'syrup', 'soda', 'bitters', 'ginb'] loop
    perform pg_temp.mv(l, 1000, 'purchase', 'order', l || '-in', '25 days', 0.01);
    perform pg_temp.cnt(l, 1000, l || '-c1', '20 days');
    perform pg_temp.mv(l, -100, 'sale', 'pos', l || '-s1', '10 days');
    perform pg_temp.cnt(l, case when l = 'syrup' then 1200 else 800 end, l || '-c2', '2 days');
  end loop;
  perform pg_temp.mv('lime', 1000, 'purchase', 'order', 'lime-in', '25 days', 0.01);
  perform pg_temp.cnt('lime', 900, 'lime-c1', '2 days');
  -- rum's bottle size is gone now, but it was poured by the glass in the window.
  perform pg_temp.draw('rum', '13', 50, 'r1', '10 days', 'pour');
  -- ... and the book opened 7 bottles for 100 glasses of 50 ml (no size printed: the pour's own 750).
  perform public.record_glass_pour(pg_temp.item('rum'), 100, 50, null, 'pos', null, null, 'pvc-test:rum-p1', now() - interval '10 days');
  perform pg_temp.cnt('rum', 800, 'rum-c3', '2 days');
  -- vermouth: its 100 in the window are whole bottles sold; a bottle was opened before the first count and one after the last.
  perform public.record_glass_pour(pg_temp.item('vermouth'), 1, 50, null, 'pos', null, null, 'pvc-test:verm-p0', now() - interval '22 days');
  perform public.record_glass_pour(pg_temp.item('vermouth'), 1, 750, null, 'pos', null, null, 'pvc-test:verm-p9', now() - interval '1 day');
  perform pg_temp.draw('vermouth', '11', 750, 'v1', '10 days', 'pour');
  -- cognac is kept in ml now, but was poured by the glass in the window (its unit changed).
  perform pg_temp.draw('cognac', '13', 50, 'k1', '10 days', 'pour');
  -- campari, the real glass path: 12 sealed bottles counted, 40 glasses of 50 ml
  -- open 3 bottles (2000 ml; 100 ml left open), then 8 sealed are counted.
  perform pg_temp.mv('campari', 12, 'purchase', 'order', 'campari-in', '25 days', 24);
  perform pg_temp.cnt('campari', 12, 'campari-c1', '20 days');
  perform public.record_glass_pour(pg_temp.item('campari'), 40, 50, null, 'pos', null, null, 'pvc-test:campari-p1', now() - interval '10 days');
  perform pg_temp.cnt('campari', 8, 'campari-c2', '2 days');
  -- The 2000 ml those glasses took, by drink; one voided in the window; one from when campari was booked by the ml.
  perform pg_temp.draw('campari', '11', 1750, 'ca1', '10 days', 'pour');
  perform pg_temp.draw('campari', '13', 250, 'ca2', '10 days', 'pour');
  perform pg_temp.draw('campari', '13', 700, 'ca3', '9 days', 'pour', '8 days');
  perform pg_temp.draw('campari', '11', 900, 'ca4', '9 days', 'book');
  -- bitters: a Bitter shot line waits at the till (a resolved one and a bad id do not count).
  insert into public.pos_unresolved_lines (restaurant_id, source, item_name, raw, created_at, resolved) values
    (pg_temp.u('1'), 'test', 'Bitter shot', jsonb_build_object('cocktail_id', pg_temp.u('14')), now() - interval '5 days', false),
    (pg_temp.u('1'), 'test', 'Negroni', jsonb_build_object('cocktail_id', pg_temp.u('11')), now() - interval '5 days', true),
    (pg_temp.u('1'), 'test', 'Bad id', jsonb_build_object('cocktail_id', 'not-a-uuid'), now() - interval '5 days', false);
end $$;

-- T1. The figure: counted use 3000 + 1000 - 2500 = 1500; booked 1200 - 100 + 50 + 60 = 1210; gap 290.
do $$
declare g jsonb := pg_temp.good(pg_temp.u('1'), 'gin');
begin
  assert g ->> 'withheld' is null, 'gin is measured: ' || coalesce(g::text, 'absent');
  assert (g ->> 'counted_use')::int = 1500, 'counted use is first + arrived - last: ' || (g ->> 'counted_use');
  assert (g ->> 'sold')::int = 1200, 'only sales inside (cf, cl]: ' || (g ->> 'sold');
  assert (g ->> 'voided_back')::int = 100, 'a void comes back: ' || (g ->> 'voided_back');
  assert (g ->> 'wasted')::int = 50 and (g ->> 'comped')::int = 60, 'waste and comp are booked';
  assert (g ->> 'booked')::int = 1210, 'booked = sold - back + waste + comp, an adjustment is not: ' || (g ->> 'booked');
  assert (g ->> 'gap')::int = 290, 'gap = counted use - booked: ' || (g ->> 'gap');
  assert (g ->> 'name') = 'PVC gin' and (g ->> 'uom') = 'ml', 'the good names itself and its unit';
  assert (g ->> 'by_the_glass')::boolean = false, 'gin is booked by the ml, not by the glass';
  assert jsonb_array_length(g -> 'by_drink') = 1
     and (g -> 'by_drink' -> 0 ->> 'name') = 'PVC Negroni'
     and (g -> 'by_drink' -> 0 ->> 'qty')::numeric = 1020,
    'by_drink: the standing draws in the window and one voided after it: ' || (g -> 'by_drink')::text;
end $$;

-- T2. Each reason withholds, with no figure.
do $$
declare g jsonb; r record;
begin
  for r in select * from (values ('cognac', 'by_the_glass'), ('lime', 'few_counts'),
                                 ('syrup', 'found_more'), ('soda', 'on_a_dish'), ('bitters', 'till_waiting')) v(l, why) loop
    g := pg_temp.good(pg_temp.u('1'), r.l);
    assert g ->> 'withheld' = r.why, r.l || ' is withheld as ' || r.why || ': ' || coalesce(g::text, 'absent');
    assert g -> 'gap' = 'null'::jsonb and g -> 'counted_use' = 'null'::jsonb and g -> 'booked' = 'null'::jsonb
       and g -> 'since' = 'null'::jsonb and g -> 'by_drink' = '[]'::jsonb, r.l || ' carries no figure';
  end loop;
  assert (pg_temp.good(pg_temp.u('1'), 'soda') ->> 'dishes')::int = 1, 'soda names its one dish';
  assert (pg_temp.good(pg_temp.u('1'), 'bitters') ->> 'waiting')::int = 1, 'one waiting line, not the resolved one';
end $$;

-- T3. A good only a deleted drink draws is not listed; measured goods sort first.
do $$
declare gs jsonb := public.drinks_poured_vs_counted(pg_temp.u('1')) -> 'goods';
begin
  assert pg_temp.good(pg_temp.u('1'), 'tonic') is null, 'a deleted drink''s good is not listed';
  assert jsonb_array_length(gs) = 9, 'nine goods in house A: ' || jsonb_array_length(gs);
  assert gs -> 0 ->> 'inventory_id' = pg_temp.item('gin')::text, 'the measured good sorts first';
  assert (select count(*) from jsonb_array_elements(gs) x where x ->> 'withheld' is null) = 3,
    'gin, campari and rum are measured: ' || gs::text;
end $$;

-- T4. Cross-house: each house reads only its own goods, and another house's
-- count of a good is never one of its counts.
do $$
declare g jsonb;
begin
  assert pg_temp.good(pg_temp.u('2'), 'gin') is null, 'house B never sees house A''s gin';
  assert pg_temp.good(pg_temp.u('1'), 'ginb') is null, 'house A never sees house B''s gin';
  g := pg_temp.good(pg_temp.u('2'), 'ginb');
  assert g ->> 'withheld' is null and (g ->> 'gap')::int = 100, 'house B''s own figure: ' || coalesce(g::text, 'absent');
  -- A stray count under house B for house A's gin, newer than A's last count.
  insert into public.stock_counts (restaurant_id, inventory_id, stock_state, expected_qty, counted_qty, source, counted_at, idempotency_key)
  values (pg_temp.u('2'), pg_temp.item('gin'), 'live', 0, 0, 'mobile_count', now() - interval '1 hour', 'pvc-test:stray');
  g := pg_temp.good(pg_temp.u('1'), 'gin');
  assert (g ->> 'counted_use')::int = 1500, 'another house''s count is not read: ' || coalesce(g::text, 'absent');
end $$;

-- T6. By the glass, in whole bottles (r115 drinks-r115-3): sealed bottles gone
-- (12 - 8 = 4) against the bottles the book opened (3): one bottle the book
-- never opened. No ml is converted; the unit is the good's own, bottle.
do $$
declare g jsonb := pg_temp.good(pg_temp.u('1'), 'campari');
begin
  assert g ->> 'withheld' is null, 'campari is measured: ' || coalesce(g::text, 'absent');
  assert (g ->> 'by_the_glass')::boolean and (g ->> 'uom') = 'bottle', 'in whole bottles, said so: ' || g::text;
  assert (g ->> 'counted_use')::int = 4, 'sealed bottles gone between the counts: ' || (g ->> 'counted_use');
  assert (g ->> 'sold')::int = 3 and (g ->> 'booked')::int = 3, 'the book opened 3 bottles for 40 glasses: ' || g::text;
  assert (g ->> 'gap')::int = 1, 'one bottle the book never opened: ' || (g ->> 'gap');
  assert (select jsonb_agg(jsonb_build_array(d ->> 'name', (d ->> 'qty')::numeric)) from jsonb_array_elements(g -> 'by_drink') d)
           = '[["PVC Negroni", 2.5], ["PVC Daiquiri", 0.3571]]'::jsonb,
    'by_drink in bottles of 700 ml, pours still standing only, never an ml row: ' || (g -> 'by_drink')::text;
  g := pg_temp.good(pg_temp.u('1'), 'rum');
  assert g ->> 'withheld' is null and (g ->> 'by_the_glass')::boolean and (g ->> 'booked')::int = 107 and (g ->> 'gap')::int = 93,
    'rum, whose pours the book opened, is measured in bottles: ' || g::text;
  assert g -> 'by_drink' = '[]'::jsonb, 'no printed size: no drawn-by in bottles, never a default 750 ml: ' || (g -> 'by_drink')::text;
end $$;

-- T7. No bottle opened in the book BETWEEN the counts: withheld, never estimated
-- (DD-r115-31 step 2). Whole bottles sold, an open before the first count, one
-- after the last, and a drink's own pour draw are none of them that record.
do $$
declare g jsonb := pg_temp.good(pg_temp.u('1'), 'vermouth');
begin
  assert g ->> 'withheld' = 'no_opens' and (g ->> 'by_the_glass')::boolean, 'vermouth is withheld as no_opens: ' || coalesce(g::text, 'absent');
  assert g -> 'gap' = 'null'::jsonb and g -> 'counted_use' = 'null'::jsonb and g -> 'booked' = 'null'::jsonb and g -> 'sold' = 'null'::jsonb
     and g -> 'since' = 'null'::jsonb and g -> 'by_drink' = '[]'::jsonb, 'and carries no figure: ' || g::text;
  assert pg_temp.good(pg_temp.u('1'), 'gin') ->> 'withheld' is null, 'a good booked by the ml needs no opens';
end $$;

-- T5. The grants: the gateway only, and invoker rights.
do $$ begin
  assert not has_function_privilege('anon', 'public.drinks_poured_vs_counted(uuid)', 'execute'), 'anon cannot run it';
  assert not has_function_privilege('authenticated', 'public.drinks_poured_vs_counted(uuid)', 'execute'), 'authenticated cannot run it';
  assert has_function_privilege('service_role', 'public.drinks_poured_vs_counted(uuid)', 'execute'), 'service_role can';
  assert not (select prosecdef from pg_proc where oid = 'public.drinks_poured_vs_counted(uuid)'::regprocedure), 'invoker rights';
  assert (select proconfig from pg_proc where oid = 'public.drinks_poured_vs_counted(uuid)'::regprocedure) = array['search_path=""'],
    'search_path is empty';
end $$;

rollback;
