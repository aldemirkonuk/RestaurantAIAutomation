-- r113 drinks: recipe_open_days names the house days that have a closed, unvoided check. Self-asserting
-- (assert -> P0004), one transaction rolled back; every fixture is SYNTHETIC with fresh uuids.
-- It must FAIL on a build without migration a_drinks_open_days_by_house_day (T1), when the voided filter is
-- dropped (T2) and when another house's check is read (T3).

begin;

create temporary table t_fx (k text primary key, v uuid) on commit drop;
insert into t_fx values ('house', gen_random_uuid()), ('other', gen_random_uuid());

insert into public.restaurants (id, name, slug)
select v, 'SYNTHETIC open-days house', 'syn-openday-' || left(replace(v::text, '-', ''), 16) from t_fx;

create function pg_temp.fx(k text) returns uuid language sql as $$ select v from t_fx where t_fx.k = $1 $$;
create function pg_temp.chk(h uuid, ext text, closed timestamptz, is_void boolean)
returns void language sql as $$
  insert into public.pos_checks (restaurant_id, source, external_check_id, opened_at, closed_at, voided, items)
  values (h, 'syn', ext, coalesce(closed, now()) - interval '1 hour', closed, is_void, '[]'::jsonb)
$$;

-- 06-10 open (two checks, one day); 06-11 has only a voided check; 06-12 only an open check; 06-13 never synced.
select pg_temp.chk(pg_temp.fx('house'), 'a1', '2026-06-10 18:00+00', false);
select pg_temp.chk(pg_temp.fx('house'), 'a2', '2026-06-10 19:00+00', false);
select pg_temp.chk(pg_temp.fx('house'), 'a3', '2026-06-11 12:00+00', true);
select pg_temp.chk(pg_temp.fx('house'), 'a4', null, false);
-- Istanbul (UTC+3): 20:59 UTC is still 06-14, 21:00 UTC is 06-15.
select pg_temp.chk(pg_temp.fx('house'), 'a5', '2026-06-14 20:59+00', false);
select pg_temp.chk(pg_temp.fx('house'), 'a6', '2026-06-14 21:00+00', false);
-- Another house's check on a day this house has none.
select pg_temp.chk(pg_temp.fx('other'), 'b1', '2026-06-13 12:00+00', false);

-- T1 the function exists, returns jsonb, and runs as its caller.
do $$
declare d boolean; r text;
begin
  select p.prosecdef, pg_get_function_result(p.oid) into d, r
    from pg_proc p join pg_namespace s on s.oid = p.pronamespace
   where s.nspname = 'public' and p.proname = 'recipe_open_days';
  assert r = 'jsonb', format('T1 FAIL recipe_open_days returns %s, expected jsonb', coalesce(r, 'nothing (missing)'));
  assert d = false, 'T1 FAIL recipe_open_days must be SECURITY INVOKER';
end $$;

-- T2 only closed, unvoided days, on the house's day; the day with no check at all is absent.
do $$
declare j jsonb := public.recipe_open_days(pg_temp.fx('house'), 'Europe/Istanbul', '2026-06-01', '2026-06-30');
begin
  assert j = '["2026-06-10", "2026-06-14", "2026-06-15"]'::jsonb,
    format('T2 FAIL open days are %s, expected 06-10, 06-14, 06-15 (a voided or open check must not open a day)', j);
end $$;

-- T3 another house's check is never read.
do $$
declare j jsonb := public.recipe_open_days(pg_temp.fx('other'), 'Europe/Istanbul', '2026-06-01', '2026-06-30');
begin
  assert j = '["2026-06-13"]'::jsonb, format('T3 FAIL the other house reads %s', j);
  assert public.recipe_open_days(gen_random_uuid(), 'UTC', '2026-06-01', '2026-06-30') = '[]'::jsonb, 'T3 FAIL no checks is not []';
end $$;

-- T4 the window's ends are house midnights.
do $$
declare j jsonb := public.recipe_open_days(pg_temp.fx('house'), 'Europe/Istanbul', '2026-06-15', '2026-06-15');
begin
  assert j = '["2026-06-15"]'::jsonb, format('T4 FAIL a one-day window reads %s', j);
end $$;

rollback;
