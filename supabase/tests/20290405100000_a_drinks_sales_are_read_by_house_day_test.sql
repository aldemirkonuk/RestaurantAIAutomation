-- r112 inventory g2: recipe_sales_by_day reads each drink's till sales by
-- HOUSE day from pos_checks.items. Self-asserting (assert -> P0004), one
-- transaction rolled back; every fixture is SYNTHETIC with fresh uuids.
-- It must FAIL on a build without migration a_drinks_sales_are_read_by_house_day
-- (T1) and when the voided filter is dropped (T3).

begin;

create temporary table t_fx (k text primary key, v uuid) on commit drop;
insert into t_fx values
  ('house', gen_random_uuid()), ('other', gen_random_uuid()),
  ('sour', gen_random_uuid()), ('spritz', gen_random_uuid());

insert into public.restaurants (id, name, slug)
select v, 'SYNTHETIC sold-by-day house', 'syn-soldday-' || left(replace(v::text, '-', ''), 16)
  from t_fx where k in ('house', 'other');

create function pg_temp.fx(k text) returns uuid language sql as $$ select v from t_fx where t_fx.k = $1 $$;

-- One check per row: (house, external id, closed_at, voided, items).
create function pg_temp.chk(h uuid, ext text, closed timestamptz, is_void boolean, items jsonb)
returns void language sql as $$
  insert into public.pos_checks (restaurant_id, source, external_check_id, opened_at, closed_at, voided, items)
  values (h, 'syn', ext, coalesce(closed, now()) - interval '1 hour', closed, is_void, items)
$$;

select pg_temp.chk(pg_temp.fx('house'), 'a1', '2026-06-10 18:00+00', false,
  jsonb_build_array(jsonb_build_object('name', 'Sour', 'qty', 2, 'cocktail_id', pg_temp.fx('sour')),
                    jsonb_build_object('name', 'Sour', 'qty', 1, 'comped', true, 'cocktail_id', pg_temp.fx('sour')),
                    jsonb_build_object('name', 'Wine', 'qty', 3)));
-- A voided check: none of it counts.
select pg_temp.chk(pg_temp.fx('house'), 'a2', '2026-06-10 19:00+00', true,
  jsonb_build_array(jsonb_build_object('name', 'Sour', 'qty', 5, 'cocktail_id', pg_temp.fx('sour'))));
-- An open check: not sold yet.
select pg_temp.chk(pg_temp.fx('house'), 'a3', null, false,
  jsonb_build_array(jsonb_build_object('name', 'Sour', 'qty', 7, 'cocktail_id', pg_temp.fx('sour'))));
-- Fractional and negative quantities; a qty that is not a number.
select pg_temp.chk(pg_temp.fx('house'), 'a4', '2026-06-11 12:00+00', false,
  jsonb_build_array(jsonb_build_object('name', 'Spritz', 'qty', 0.5, 'cocktail_id', pg_temp.fx('spritz')),
                    jsonb_build_object('name', 'Sour', 'qty', -1, 'cocktail_id', pg_temp.fx('sour')),
                    jsonb_build_object('name', 'Sour', 'qty', 'two', 'cocktail_id', pg_temp.fx('sour'))));
-- Another house's check for the same drink id.
select pg_temp.chk(pg_temp.fx('other'), 'b1', '2026-06-10 18:00+00', false,
  jsonb_build_array(jsonb_build_object('name', 'Sour', 'qty', 40, 'cocktail_id', pg_temp.fx('sour'))));
-- Istanbul (UTC+3 all year): 20:59 UTC is still the 12th, 21:00 UTC is the 13th.
select pg_temp.chk(pg_temp.fx('house'), 'a5', '2026-06-12 20:59+00', false,
  jsonb_build_array(jsonb_build_object('qty', 1, 'cocktail_id', pg_temp.fx('spritz'))));
select pg_temp.chk(pg_temp.fx('house'), 'a6', '2026-06-12 21:00+00', false,
  jsonb_build_array(jsonb_build_object('qty', 1, 'cocktail_id', pg_temp.fx('spritz'))));
-- New York: 2026-03-08 is 23 hours (spring forward), 2026-11-01 is 25 hours (fall back).
select pg_temp.chk(pg_temp.fx('house'), 'n1', '2026-03-09 03:30+00', false,  -- 23:30 EDT on the 8th
  jsonb_build_array(jsonb_build_object('qty', 1, 'cocktail_id', pg_temp.fx('sour'))));
select pg_temp.chk(pg_temp.fx('house'), 'n2', '2026-03-09 04:30+00', false,  -- 00:30 EDT on the 9th
  jsonb_build_array(jsonb_build_object('qty', 1, 'cocktail_id', pg_temp.fx('sour'))));
select pg_temp.chk(pg_temp.fx('house'), 'n3', '2026-11-02 04:30+00', false,  -- 23:30 EST on 11-01
  jsonb_build_array(jsonb_build_object('qty', 1, 'cocktail_id', pg_temp.fx('sour'))));
select pg_temp.chk(pg_temp.fx('house'), 'n4', '2026-11-01 04:30+00', false,  -- 00:30 EDT on 11-01
  jsonb_build_array(jsonb_build_object('qty', 1, 'cocktail_id', pg_temp.fx('sour'))));

-- T1 the function exists, returns jsonb, and runs as its caller.
do $$
declare d boolean; r text;
begin
  select p.prosecdef, pg_get_function_result(p.oid) into d, r
    from pg_proc p join pg_namespace s on s.oid = p.pronamespace
   where s.nspname = 'public' and p.proname = 'recipe_sales_by_day';
  assert r = 'jsonb', format('T1 FAIL recipe_sales_by_day returns %s, expected jsonb', coalesce(r, 'nothing (missing)'));
  assert d = false, 'T1 FAIL recipe_sales_by_day must be SECURITY INVOKER';
end $$;

-- T2 a sale, a comp and a line with no drink, on the house's day.
do $$
declare j jsonb := public.recipe_sales_by_day(pg_temp.fx('house'), 'Europe/Istanbul', '2026-06-01', '2026-06-30');
begin
  assert j -> pg_temp.fx('sour')::text -> '2026-06-10' = '[2, 1, 0]'::jsonb,
    format('T2 FAIL sour on 06-10 is %s, expected [2, 1, 0]', j -> pg_temp.fx('sour')::text -> '2026-06-10');
end $$;

-- T3 a voided check and an open check are left out (5 and 7 would show here).
do $$
declare j jsonb := public.recipe_sales_by_day(pg_temp.fx('house'), 'Europe/Istanbul', '2026-06-10', '2026-06-10');
begin
  assert (j -> pg_temp.fx('sour')::text -> '2026-06-10' ->> 0)::numeric = 2,
    format('T3 FAIL sold on 06-10 is %s: a voided or open check was counted', j -> pg_temp.fx('sour')::text -> '2026-06-10');
end $$;

-- T4 fractional qty kept, negative qty nets on its own day, a non-number qty is unread.
do $$
declare j jsonb := public.recipe_sales_by_day(pg_temp.fx('house'), 'Europe/Istanbul', '2026-06-11', '2026-06-11');
begin
  assert j -> pg_temp.fx('spritz')::text -> '2026-06-11' = '[0.5, 0, 0]'::jsonb,
    format('T4 FAIL spritz %s', j -> pg_temp.fx('spritz')::text -> '2026-06-11');
  assert j -> pg_temp.fx('sour')::text -> '2026-06-11' = '[-1, 0, 1]'::jsonb,
    format('T4 FAIL sour %s, expected [-1, 0, 1] (netted, never clamped; one unread line)', j -> pg_temp.fx('sour')::text -> '2026-06-11');
end $$;

-- T5 another house's check is never read, not even for the same drink id.
do $$
declare j jsonb := public.recipe_sales_by_day(pg_temp.fx('other'), 'Europe/Istanbul', '2026-06-01', '2026-06-30');
begin
  assert j = jsonb_build_object(pg_temp.fx('sour')::text, jsonb_build_object('2026-06-10', '[40, 0, 0]'::jsonb)),
    format('T5 FAIL the other house reads %s', j);
end $$;

-- T6 Istanbul's midnight is 21:00 UTC, and the range's ends are house midnights.
do $$
declare j jsonb := public.recipe_sales_by_day(pg_temp.fx('house'), 'Europe/Istanbul', '2026-06-12', '2026-06-12');
begin
  assert j -> pg_temp.fx('spritz')::text = '{"2026-06-12": [1, 0, 0]}'::jsonb,
    format('T6 FAIL Istanbul 06-12 is %s (20:59 UTC is the 12th, 21:00 UTC the 13th)', j -> pg_temp.fx('spritz')::text);
end $$;

-- T7 New York's 23-hour and 25-hour days are each one house day.
do $$
declare
  spring jsonb := public.recipe_sales_by_day(pg_temp.fx('house'), 'America/New_York', '2026-03-08', '2026-03-09');
  fall jsonb := public.recipe_sales_by_day(pg_temp.fx('house'), 'America/New_York', '2026-11-01', '2026-11-01');
begin
  assert spring -> pg_temp.fx('sour')::text = '{"2026-03-08": [1, 0, 0], "2026-03-09": [1, 0, 0]}'::jsonb,
    format('T7 FAIL spring-forward days %s', spring -> pg_temp.fx('sour')::text);
  assert fall -> pg_temp.fx('sour')::text = '{"2026-11-01": [2, 0, 0]}'::jsonb,
    format('T7 FAIL the 25-hour day %s, expected both checks on 11-01', fall -> pg_temp.fx('sour')::text);
end $$;

-- T8 nothing sold is an empty object, never null.
do $$
begin
  assert public.recipe_sales_by_day(gen_random_uuid(), 'UTC', '2026-06-01', '2026-06-30') = '{}'::jsonb, 'T8 FAIL no sales is not {}';
end $$;

rollback;
