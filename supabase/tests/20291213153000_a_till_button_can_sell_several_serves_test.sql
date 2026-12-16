-- r115 drinks-g1: a till button can sell several serves of its drink.
-- recipe_sales_by_day counts each line's qty times its stamped
-- serves_per_sale (1 when unstamped), in sold and in given; the mapping
-- column has a band, needs a recipe, and lets the recipe be deleted.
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

rollback;
