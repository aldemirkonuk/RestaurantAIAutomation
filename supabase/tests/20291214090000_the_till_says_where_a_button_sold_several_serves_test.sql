-- r115 drinks-r115-2: recipe_sales_by_day says how many of a day's sold lines
-- came from a button that is not 1 serve a sale, by the stamp each sale kept.
-- Self-asserting (assert -> P0004), rolled back, SYNTHETIC rows only. It must
-- FAIL without migration the_till_says_where_a_button_sold_several_serves.

begin;

create temporary table t_fx (k text primary key, v uuid) on commit drop;
insert into t_fx values ('house', gen_random_uuid()), ('other', gen_random_uuid()), ('negroni', gen_random_uuid()), ('spritz', gen_random_uuid());
create function pg_temp.fx(k text) returns uuid language sql as $$ select v from t_fx where t_fx.k = $1 $$;
insert into public.restaurants (id, name, slug)
select v, 'SYNTHETIC several-serves house', 'syn-sev-' || left(replace(v::text, '-', ''), 16) from t_fx where k in ('house', 'other');
insert into public.cocktails (id, restaurant_id, name) values
  (pg_temp.fx('negroni'), pg_temp.fx('house'), 'SYNTHETIC Negroni'), (pg_temp.fx('spritz'), pg_temp.fx('house'), 'SYNTHETIC Spritz');
-- The button is a pitcher today. Past lines keep their own stamp, so this must change nothing below.
insert into public.pos_item_mappings (restaurant_id, source, external_item_id, item_name, cocktail_id, serves_per_sale)
values (pg_temp.fx('house'), '*', 'btn-spritz', 'Spritz carafe', pg_temp.fx('spritz'), 4);

create function pg_temp.chk(h uuid, ext text, d date, voided boolean, items jsonb) returns void language sql as $$
  insert into public.pos_checks (restaurant_id, source, external_check_id, opened_at, closed_at, voided, items)
  values (h, 'syn', ext, d + time '17:00', d + time '18:00', voided, items)
$$;
create function pg_temp.line(drink text, qty jsonb, spp jsonb, comped boolean default false) returns jsonb language sql as $$
  select jsonb_strip_nulls(jsonb_build_object('name', drink, 'cocktail_id', pg_temp.fx(drink), 'qty', qty, 'serves_per_sale', spp, 'comped', comped))
$$;
create function pg_temp.cell(h text, drink text, d date) returns jsonb language sql as $$
  select public.recipe_sales_by_day(pg_temp.fx(h), 'UTC', d, d) -> pg_temp.fx(drink)::text -> d::text
$$;

select pg_temp.chk(pg_temp.fx('house'), 'a', '2026-06-10', false, jsonb_build_array(
  pg_temp.line('negroni', '2', '4'), pg_temp.line('negroni', '3', null), pg_temp.line('negroni', '1', '1'),
  pg_temp.line('negroni', '1', '4', true),
  pg_temp.line('spritz', '3', null)));
select pg_temp.chk(pg_temp.fx('house'), 'b', '2026-06-11', false, jsonb_build_array(
  pg_temp.line('negroni', '1', '4'), pg_temp.line('negroni', '-1', '4'), pg_temp.line('spritz', '1', '0.5'),
  pg_temp.line('spritz', '"x"', '4'), pg_temp.line('spritz', '1', '"four"')));
select pg_temp.chk(pg_temp.fx('house'), 'void', '2026-06-12', true, jsonb_build_array(pg_temp.line('negroni', '1', '4')));
select pg_temp.chk(pg_temp.fx('house'), 'comp', '2026-06-13', false, jsonb_build_array(pg_temp.line('negroni', '1', '4', true)));
select pg_temp.chk(pg_temp.fx('other'), 'o', '2026-06-10', false, jsonb_build_array(pg_temp.line('spritz', '1', '4')));

do $$
begin
  -- V1: one sale line of two pitchers is 8 serves and one line; the unstamped, the 1-serve and the comped line are not counted.
  assert pg_temp.cell('house', 'negroni', '2026-06-10') = '[12, 4, 0, 1]'::jsonb, format('V1 FAIL negroni %s', pg_temp.cell('house', 'negroni', '2026-06-10'));
  -- V2: no such line leaves the cell as it was, whatever the mapping says today, and whatever another house rang.
  assert pg_temp.cell('house', 'spritz', '2026-06-10') = '[3, 0, 0]'::jsonb, format('V2 FAIL spritz %s', pg_temp.cell('house', 'spritz', '2026-06-10'));
  -- V3: sold and refunded nets to 0 serves and was still rung twice.
  assert pg_temp.cell('house', 'negroni', '2026-06-11') = '[0, 0, 0, 2]'::jsonb, format('V3 FAIL negroni %s', pg_temp.cell('house', 'negroni', '2026-06-11'));
  -- V4: a half pour counts; a line whose qty or stamp is not a number is unread, not counted here.
  assert pg_temp.cell('house', 'spritz', '2026-06-11') = '[0.5, 0, 2, 1]'::jsonb, format('V4 FAIL spritz %s', pg_temp.cell('house', 'spritz', '2026-06-11'));
  -- V5: a voided check is not read; a day with only a comped pitcher has no fourth number.
  assert pg_temp.cell('house', 'negroni', '2026-06-12') is null, 'V5 FAIL a voided pitcher was read';
  assert pg_temp.cell('house', 'negroni', '2026-06-13') = '[0, 4, 0]'::jsonb, format('V5 FAIL comp %s', pg_temp.cell('house', 'negroni', '2026-06-13'));
  -- V6: the gateway only, invoker rights.
  assert not has_function_privilege('anon', 'public.recipe_sales_by_day(uuid, text, date, date)', 'execute')
     and not has_function_privilege('authenticated', 'public.recipe_sales_by_day(uuid, text, date, date)', 'execute')
     and has_function_privilege('service_role', 'public.recipe_sales_by_day(uuid, text, date, date)', 'execute'), 'V6 FAIL grants';
  assert not (select prosecdef from pg_proc where oid = 'public.recipe_sales_by_day(uuid, text, date, date)'::regprocedure), 'V6 FAIL invoker rights';
end $$;

rollback;
