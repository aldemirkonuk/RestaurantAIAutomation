-- r115 drinks-g1: a till button can sell several serves of its drink.
-- recipe_sales_by_day counts each line's qty times its stamped
-- serves_per_sale (1 when unstamped), in sold and in given; the mapping
-- column has a band, needs a recipe, and lets the recipe be deleted. A stored
-- line keeps what it was counted and drawn with (K1-K5).
-- Self-asserting (assert -> P0004), one transaction rolled back; every
-- fixture is SYNTHETIC with fresh uuids. It must FAIL on a build without
-- migration a_till_button_can_sell_several_serves (S1, S2).

begin;

create temporary table t_fx (k text primary key, v uuid) on commit drop;
insert into t_fx values
  ('house', gen_random_uuid()), ('other', gen_random_uuid()),
  ('negroni', gen_random_uuid()), ('spritz', gen_random_uuid());

insert into public.restaurants (id, name, slug)
select v, 'SYNTHETIC serves-per-sale house', 'syn-spp-' || left(replace(v::text, '-', ''), 16)
  from t_fx where k in ('house', 'other');

create function pg_temp.fx(k text) returns uuid language sql as $$ select v from t_fx where t_fx.k = $1 $$;

insert into public.cocktails (id, restaurant_id, name) values
  (pg_temp.fx('negroni'), pg_temp.fx('house'), 'SYNTHETIC Negroni'),
  (pg_temp.fx('spritz'), pg_temp.fx('house'), 'SYNTHETIC Spritz');

create function pg_temp.chk(h uuid, ext text, closed timestamptz, items jsonb)
returns void language sql as $$
  insert into public.pos_checks (restaurant_id, source, external_check_id, opened_at, closed_at, voided, items)
  values (h, 'syn', ext, closed - interval '1 hour', closed, false, items)
$$;

-- 06-10: two pitchers (4 serves each), one comped pitcher, one plain Negroni
-- with no stamp, one with a JSON null stamp, and one half-pour Spritz.
select pg_temp.chk(pg_temp.fx('house'), 'p1', '2026-06-10 18:00+00',
  jsonb_build_array(
    jsonb_build_object('name', 'Negroni pitcher', 'qty', 2, 'serves_per_sale', 4, 'cocktail_id', pg_temp.fx('negroni')),
    jsonb_build_object('name', 'Negroni pitcher', 'qty', 1, 'serves_per_sale', 4, 'comped', true, 'cocktail_id', pg_temp.fx('negroni')),
    jsonb_build_object('name', 'Negroni', 'qty', 1, 'cocktail_id', pg_temp.fx('negroni')),
    jsonb_build_object('name', 'Negroni', 'qty', 1, 'serves_per_sale', null, 'cocktail_id', pg_temp.fx('negroni')),
    jsonb_build_object('name', 'Spritz half', 'qty', 3, 'serves_per_sale', 0.5, 'cocktail_id', pg_temp.fx('spritz'))));
-- 06-11: a refunded pitcher (negative qty) and a stamp that is not a number.
select pg_temp.chk(pg_temp.fx('house'), 'p2', '2026-06-11 18:00+00',
  jsonb_build_array(
    jsonb_build_object('name', 'Negroni pitcher', 'qty', -1, 'serves_per_sale', 4, 'cocktail_id', pg_temp.fx('negroni')),
    jsonb_build_object('name', 'Negroni pitcher', 'qty', 1, 'serves_per_sale', 'four', 'cocktail_id', pg_temp.fx('negroni'))));
-- Another house sells pitchers of a drink with the same id.
select pg_temp.chk(pg_temp.fx('other'), 'o1', '2026-06-10 18:00+00',
  jsonb_build_array(
    jsonb_build_object('name', 'Negroni pitcher', 'qty', 5, 'serves_per_sale', 4, 'cocktail_id', pg_temp.fx('negroni'))));

-- S1 sold and given are serves: 2x4 + 1 + 1 = 10 sold, 1x4 = 4 given.
do $$
declare j jsonb := public.recipe_sales_by_day(pg_temp.fx('house'), 'UTC', '2026-06-10', '2026-06-10');
begin
  assert j -> pg_temp.fx('negroni')::text -> '2026-06-10' = '[10, 4, 0, 1]'::jsonb,
    format('S1 FAIL negroni on 06-10 is %s, expected [10, 4, 0, 1] (pitchers x4, unstamped x1, comp scales; one sold line of several serves)',
           j -> pg_temp.fx('negroni')::text -> '2026-06-10');
  assert (j -> pg_temp.fx('spritz')::text -> '2026-06-10' ->> 0)::numeric = 1.5,
    format('S1 FAIL spritz half pours are %s, expected 1.5', j -> pg_temp.fx('spritz')::text -> '2026-06-10');
end $$;

-- S2 a refund scales the same way; a stamp that is not a number is unread.
do $$
declare j jsonb := public.recipe_sales_by_day(pg_temp.fx('house'), 'UTC', '2026-06-11', '2026-06-11');
begin
  assert j -> pg_temp.fx('negroni')::text -> '2026-06-11' = '[-4, 0, 1, 1]'::jsonb,
    format('S2 FAIL negroni on 06-11 is %s, expected [-4, 0, 1, 1]', j -> pg_temp.fx('negroni')::text -> '2026-06-11');
end $$;

-- S3 another house's pitchers are never read.
do $$
declare j jsonb := public.recipe_sales_by_day(pg_temp.fx('house'), 'UTC', '2026-06-01', '2026-06-30');
begin
  assert (j -> pg_temp.fx('negroni')::text -> '2026-06-10' ->> 0)::numeric = 10,
    format('S3 FAIL the house reads the other house''s pitchers: %s', j -> pg_temp.fx('negroni')::text);
  assert public.recipe_sales_by_day(pg_temp.fx('other'), 'UTC', '2026-06-10', '2026-06-10')
           -> pg_temp.fx('negroni')::text -> '2026-06-10' = '[20, 0, 0, 1]'::jsonb,
    'S3 FAIL the other house does not read its own 5 pitchers as 20 serves';
end $$;

-- S4 the column: band 0.25..50, only on a button that names a recipe.
insert into public.pos_item_mappings (restaurant_id, source, external_item_id, item_name, cocktail_id, serves_per_sale)
values (pg_temp.fx('house'), '*', 'btn-pitcher', 'Negroni pitcher', pg_temp.fx('negroni'), 4);
do $$
begin
  begin
    update public.pos_item_mappings set serves_per_sale = 0.2 where external_item_id = 'btn-pitcher';
    raise exception 'S4 FAIL 0.2 serves was stored';
  exception when check_violation then null;
  end;
  begin
    update public.pos_item_mappings set serves_per_sale = 51 where external_item_id = 'btn-pitcher';
    raise exception 'S4 FAIL 51 serves was stored';
  exception when check_violation then null;
  end;
end $$;

-- S5 a button that stops naming a recipe drops its serves (the trigger), so
-- the auto-map moving it to a shelf good is not refused.
insert into public.pos_item_mappings (restaurant_id, source, external_item_id, item_name, cocktail_id, serves_per_sale, serves_per_sale_set_at)
values (pg_temp.fx('house'), '*', 'btn-carafe', 'Spritz carafe', pg_temp.fx('spritz'), 2, now());
update public.pos_item_mappings set cocktail_id = null where external_item_id = 'btn-carafe';
do $$
declare s numeric; t timestamptz;
begin
  select serves_per_sale, serves_per_sale_set_at into s, t from public.pos_item_mappings where external_item_id = 'btn-carafe';
  assert s is null and t is null, format('S5 FAIL a button with no recipe keeps serves %s set %s', s, t);
end $$;

-- S6 deleting a recipe a pitcher button sells is not refused, and the button keeps no serves.
delete from public.cocktails where id = pg_temp.fx('negroni');
do $$
declare s numeric; c uuid;
begin
  select serves_per_sale, cocktail_id into s, c from public.pos_item_mappings where external_item_id = 'btn-pitcher';
  assert c is null and s is null, format('S6 FAIL after the recipe went, the button reads cocktail %s serves %s', c, s);
end $$;


-- K1-K5 a stored line keeps what it counted. One lemon is one serve, so the
-- lemons a sale drew are the serves it drew. send() is the gateway's two
-- steps: store the check with the button's number NOW, then draw (or give
-- back) from the line as stored.
insert into t_fx values ('mule', gen_random_uuid()), ('lemon', gen_random_uuid());
insert into public.cocktails (id, restaurant_id, name) values (pg_temp.fx('mule'), pg_temp.fx('house'), 'SYNTHETIC Mule');
insert into public.restaurant_inventory (id, restaurant_id, kind, uom, display_name, identity_provenance)
values (pg_temp.fx('lemon'), pg_temp.fx('house'), 'food', 'each', 'SYNTHETIC Lemon', 'house_declared');
insert into public.inventory_lots (restaurant_id, inventory_id, qty, open_bottle_ml, received_at)
values (pg_temp.fx('house'), pg_temp.fx('lemon'), 100, 0, now() - interval '5 days');

create function pg_temp.line(ext text, spp numeric, drink text default 'mule', qty numeric default 1, id text default 'L1')
returns jsonb language sql as $$
  select jsonb_build_object('name', 'Mule pitcher', 'external_item_id', 'btn-mule', 'qty', qty, 'serves_per_sale', spp,
                            'cocktail_id', pg_temp.fx(drink), 'sale_key', 'pos:syn:' || ext || ':L:' || id)
$$;
create function pg_temp.send(ext text, items jsonb, draw boolean default true, void boolean default false, closed boolean default true)
returns void language plpgsql as $$
declare l jsonb;
begin
  insert into public.pos_checks as c (restaurant_id, source, external_check_id, opened_at, closed_at, voided, items)
  values (pg_temp.fx('house'), 'syn', ext, '2026-07-01 17:00+00', case when closed then timestamptz '2026-07-01 18:00+00' end, void, items)
  on conflict (restaurant_id, source, external_check_id)
    do update set closed_at = excluded.closed_at, voided = excluded.voided, items = excluded.items;
  if not draw or not closed then return; end if;
  for l in select e from public.pos_checks c, jsonb_array_elements(c.items) e
            where c.restaurant_id = pg_temp.fx('house') and c.external_check_id = ext loop
    if void then
      perform public.reverse_recipe_draw(pg_temp.fx('house'), l ->> 'sale_key');
    elsif (l ->> 'qty')::numeric > 0 and l ->> 'serves_per_sale' is distinct from 'not_known' then
      perform public.record_recipe_draw(pg_temp.fx('house'), l ->> 'sale_key', gen_random_uuid(), (l ->> 'cocktail_id')::uuid,
        jsonb_build_array(jsonb_build_object('inventory_id', pg_temp.fx('lemon'), 'via', 'book', 'base_unit', 'each_milli', 'base_per_unit', '1000',
          'exact_micro', ((l ->> 'qty')::numeric * coalesce((l ->> 'serves_per_sale')::numeric, 1) * 1000000000)::bigint::text)));
    end if;
  end loop;
end $$;
-- [serves counted, lines unread, serves drawn and not given back] for one check.
create function pg_temp.tell(ext text, drink text default 'mule') returns jsonb language plpgsql as $$
declare j jsonb; d bigint;
begin
  create temporary table t_hide on commit drop as select id, voided from public.pos_checks
    where restaurant_id = pg_temp.fx('house') and external_check_id <> ext;
  update public.pos_checks c set voided = true from t_hide h where h.id = c.id;
  j := public.recipe_sales_by_day(pg_temp.fx('house'), 'UTC', '2026-07-01', '2026-07-01') -> pg_temp.fx(drink)::text -> '2026-07-01';
  update public.pos_checks c set voided = h.voided from t_hide h where h.id = c.id;
  drop table t_hide;
  select coalesce(sum(r.units - coalesce(r.units_returned, 0)), 0) into d from public.recipe_draws r
   where r.restaurant_id = pg_temp.fx('house') and r.sale_key like 'pos:syn:' || ext || ':%';
  return jsonb_build_array(coalesce((j ->> 0)::numeric, 0)::float8, coalesce((j ->> 2)::int, 0), d);
end $$;
create function pg_temp.want(what text, ext text, want jsonb, drink text default 'mule') returns void language plpgsql as $$
begin
  assert pg_temp.tell(ext, drink) = want,
    format('%s FAIL [counted, unread, drawn] is %s, expected %s', what, pg_temp.tell(ext, drink), want);
end $$;

do $$
declare before jsonb;
begin
  -- K1 the number set, changed and cleared after the sale; the check re-sent each time.
  perform pg_temp.send('k1a', jsonb_build_array(pg_temp.line('k1a', null)));
  perform pg_temp.send('k1a', jsonb_build_array(pg_temp.line('k1a', 4)));
  perform pg_temp.want('K1 set', 'k1a', '[1, 0, 1]');
  perform pg_temp.send('k1b', jsonb_build_array(pg_temp.line('k1b', 4)));
  perform pg_temp.send('k1b', jsonb_build_array(pg_temp.line('k1b', 2)));
  perform pg_temp.want('K1 changed', 'k1b', '[4, 0, 4]');
  perform pg_temp.send('k1b', jsonb_build_array(pg_temp.line('k1b', null)));
  perform pg_temp.want('K1 cleared', 'k1b', '[4, 0, 4]');
  -- K1 the button sells another drink now, or none: the sale stays the drink it drew.
  perform pg_temp.send('k1b', jsonb_build_array(pg_temp.line('k1b', 2, 'spritz')));
  perform pg_temp.want('K1 relinked', 'k1b', '[4, 0, 4]');
  perform pg_temp.send('k1b', jsonb_build_array(pg_temp.line('k1b', null, 'nothing')));
  perform pg_temp.want('K1 unlinked', 'k1b', '[4, 0, 4]');
  -- A void gives back what was drawn and counts nothing; a late copy of the sale is not known (K5).
  perform pg_temp.send('k1b', jsonb_build_array(pg_temp.line('k1b', 2)), void => true);
  perform pg_temp.want('K1 void', 'k1b', '[0, 0, 0]');
  perform pg_temp.send('k1b', jsonb_build_array(pg_temp.line('k1b', 2)));
  perform pg_temp.want('K5 sale after void', 'k1b', '[0, 1, 0]');
  perform pg_temp.send('k1b', jsonb_build_array(pg_temp.line('k1b', 2)));
  perform pg_temp.want('K5 again', 'k1b', '[0, 1, 0]');

  -- K2 the first draw failed: stored, nothing drawn. The retry draws what was counted.
  perform pg_temp.send('k2', jsonb_build_array(pg_temp.line('k2', null)), draw => false);
  perform pg_temp.send('k2', jsonb_build_array(pg_temp.line('k2', 4)));
  perform pg_temp.want('K2', 'k2', '[1, 0, 1]');

  -- K2 two deliveries at once: both stored before either drew.
  perform pg_temp.send('k2b', jsonb_build_array(pg_temp.line('k2b', 4)), draw => false);
  perform pg_temp.send('k2b', jsonb_build_array(pg_temp.line('k2b', 2)), draw => false);
  perform pg_temp.send('k2b', jsonb_build_array(pg_temp.line('k2b', null)));
  perform pg_temp.want('K2 together', 'k2b', '[4, 0, 4]');

  -- K3 an open check takes the number at close; an undrawn line follows a corrected recipe.
  perform pg_temp.send('k3a', jsonb_build_array(pg_temp.line('k3a', null)), closed => false);
  perform pg_temp.send('k3a', jsonb_build_array(pg_temp.line('k3a', 4)));
  perform pg_temp.want('K3 closed later', 'k3a', '[4, 0, 4]');
  perform pg_temp.send('k3b', jsonb_build_array(pg_temp.line('k3b', null, 'spritz')), draw => false);
  perform pg_temp.send('k3b', jsonb_build_array(pg_temp.line('k3b', 4)));
  perform pg_temp.want('K3 recipe corrected', 'k3b', '[4, 0, 4]');
  -- ... but a drawn check opened again and closed again keeps its number.
  perform pg_temp.send('k3a', jsonb_build_array(pg_temp.line('k3a', 2)), closed => false);
  perform pg_temp.send('k3a', jsonb_build_array(pg_temp.line('k3a', 2)));
  perform pg_temp.want('K3 reopened', 'k3a', '[4, 0, 4]');

  -- K4 a refund line counts back the serves its sale counted, not today's number.
  perform pg_temp.send('k4', jsonb_build_array(pg_temp.line('k4', null)));
  perform pg_temp.send('k4', jsonb_build_array(pg_temp.line('k4', 4, qty => -1, id => 'R1'), pg_temp.line('k4', 4)));
  perform pg_temp.want('K4', 'k4', '[0, 0, 1]');
  perform pg_temp.send('k4b', jsonb_build_array(pg_temp.line('k4b', null)));
  perform pg_temp.send('k4b', jsonb_build_array(pg_temp.line('k4b', 4, qty => -1, id => 'R1')));
  perform pg_temp.want('K4 refund alone', 'k4b', '[-1, 0, 1]');

  -- K5 a drawn line that left the check and came back.
  perform pg_temp.send('k5', jsonb_build_array(pg_temp.line('k5', 4), pg_temp.line('k5', 4, id => 'L2')));
  perform pg_temp.send('k5', jsonb_build_array(pg_temp.line('k5', 2, id => 'L2')));
  perform pg_temp.send('k5', jsonb_build_array(pg_temp.line('k5', 2), pg_temp.line('k5', 2, id => 'L2')));
  perform pg_temp.want('K5 came back', 'k5', '[4, 1, 8]');

  -- A drawn line stored before lines carried a key drew 1 a sale and stays 1.
  perform pg_temp.send('k6', jsonb_build_array(pg_temp.line('k6', null)));
  alter table public.pos_checks disable trigger pos_checks_lines_keep_their_serves;
  update public.pos_checks set items = jsonb_build_array(pg_temp.line('k6', null) - 'sale_key' - 'serves_per_sale')
   where external_check_id = 'k6' and restaurant_id = pg_temp.fx('house');
  alter table public.pos_checks enable trigger pos_checks_lines_keep_their_serves;
  perform pg_temp.send('k6', jsonb_build_array(pg_temp.line('k6', 4)));
  perform pg_temp.want('K1 older line', 'k6', '[1, 0, 1]');

  -- Till keys carry no house: another house's draw under the same key says nothing here.
  insert into public.restaurant_inventory (id, restaurant_id, kind, uom, display_name, identity_provenance)
  values (pg_temp.fx('negroni'), pg_temp.fx('other'), 'food', 'each', 'SYNTHETIC their lemon', 'house_declared');
  insert into public.recipe_draws (draw_key, sale_key, restaurant_id, inventory_id, via, base_unit, base_per_unit, exact_micro, carry_in, carry_out, units, version_id)
  values ('k7-theirs', 'pos:syn:k7:L:L1', pg_temp.fx('other'), pg_temp.fx('negroni'), 'book', 'each_milli', 1000, 1000000000, 0, 0, 1, gen_random_uuid());
  perform pg_temp.send('k7', jsonb_build_array(pg_temp.line('k7', null)), closed => false);
  perform pg_temp.send('k7', jsonb_build_array(pg_temp.line('k7', 4)));
  perform pg_temp.want('K other house', 'k7', '[4, 0, 4]');

  -- Nothing else on a line or a check is touched, and lines keep their order.
  select items into before from public.pos_checks where external_check_id = 'p1' and restaurant_id = pg_temp.fx('house');
  update public.pos_checks set items = before where external_check_id = 'p1' and restaurant_id = pg_temp.fx('house');
  assert before = (select items from public.pos_checks where external_check_id = 'p1' and restaurant_id = pg_temp.fx('house')),
    'K FAIL lines with no sale key were changed';
end $$;

rollback;
