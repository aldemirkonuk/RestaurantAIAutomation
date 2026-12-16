-- menu_live_line_counts called AS each role (r115 menu-r115-3). The sibling
-- test reads the privileges as a superuser; this one makes the calls.
--
-- service_role bypasses RLS, so p_restaurant_id inside the function is the only
-- thing between one house and another's counts: it is pinned here as that role.
--
-- Plain Postgres only (the pgtest template). It stops before its first denied
-- call on a Supabase image: supabase/postgres 17.6.1.106 crashes the whole
-- server on an EXECUTE denial. One transaction, rolled back.

begin;

do $$
begin
  if concat_ws(',', current_setting('shared_preload_libraries', true), current_setting('session_preload_libraries', true)) like '%supautils%' then
    raise exception 'NOT RUN: this is a Supabase image, where a denied call can crash the server. Run it on plain Postgres.';
  end if;
end $$;

insert into public.restaurants (id, name, slug) values
  ('11150000-0000-4000-8000-000000000001', 'House one', 'r115-counts-one'),
  ('11150000-0000-4000-8000-000000000002', 'House two', 'r115-counts-two');
insert into public.restaurant_menus (id, restaurant_id, name) values
  ('22250000-0000-4000-8000-000000000001', '11150000-0000-4000-8000-000000000001', 'One'),
  ('22250000-0000-4000-8000-000000000002', '11150000-0000-4000-8000-000000000002', 'Two');
insert into public.menu_items (restaurant_id, menu_id, name, status)
select '11150000-0000-4000-8000-000000000001'::uuid, '22250000-0000-4000-8000-000000000001'::uuid, 'a' || g, 'approved' from generate_series(1, 3) g
union all select '11150000-0000-4000-8000-000000000001', '22250000-0000-4000-8000-000000000001', 'gone', 'discarded'
union all select '11150000-0000-4000-8000-000000000002', '22250000-0000-4000-8000-000000000002', 'b' || g, 'approved' from generate_series(1, 4) g;

-- The platform gives service_role its table rights; plain Postgres does not.
-- The browser roles get the same SELECT here so that a denial below can only
-- come from the function, never from the table under it (its RLS policy reads
-- users as the caller).
grant select on public.menu_items to service_role, anon, authenticated;
grant select on public.users to anon, authenticated;

-- R1 the gateway's role: its own house's counts, and no row for another's menu.
set local role service_role;
do $$
declare
  h1 constant uuid := '11150000-0000-4000-8000-000000000001';
  h2 constant uuid := '11150000-0000-4000-8000-000000000002';
  m1 constant uuid := '22250000-0000-4000-8000-000000000001';
  m2 constant uuid := '22250000-0000-4000-8000-000000000002';
  said text;
begin
  -- Control: this role does see the other house's lines, so the empty answers
  -- below are the function's house filter and not RLS.
  if (select count(*) from public.menu_items where menu_id = m2) <> 4 then
    raise exception 'R1 control: service_role does not see the other house''s lines';
  end if;
  select string_agg(menu_id || '=' || live, ',') into said from public.menu_live_line_counts(h1, array[m1, m2]);
  if said is distinct from m1 || '=3' then raise exception 'R1: house one, both menus: %', said; end if;
  select string_agg(menu_id || '=' || live, ',') into said from public.menu_live_line_counts(h1, array[m2]);
  if said is not null then raise exception 'R1: house one was given house two''s menu: %', said; end if;
  select string_agg(menu_id || '=' || live, ',') into said from public.menu_live_line_counts(h2, array[m1]);
  if said is not null then raise exception 'R1: house two was given house one''s menu: %', said; end if;
  select string_agg(menu_id || '=' || live, ',') into said from public.menu_live_line_counts(null, array[m1, m2]);
  if said is not null then raise exception 'R1: no house was given counts: %', said; end if;
  raise notice 'PASS R1 service_role: its house''s counts only';
end $$;
reset role;

-- R2 the browser roles: the call itself is refused, by name.
set local role anon;
do $$
begin
  perform count(*) from public.menu_items; -- the table is not what refuses
  begin
    perform * from public.menu_live_line_counts('11150000-0000-4000-8000-000000000001', array['22250000-0000-4000-8000-000000000001'::uuid]);
  exception when insufficient_privilege then
    if sqlerrm not like '%function menu_live_line_counts%' then raise exception 'R2 anon: refused by something else: %', sqlerrm; end if;
    raise notice 'PASS R2 anon is refused';
    return;
  end;
  raise exception 'R2: anon called menu_live_line_counts';
end $$;
reset role;

set local role authenticated;
do $$
begin
  perform count(*) from public.menu_items;
  begin
    perform * from public.menu_live_line_counts('11150000-0000-4000-8000-000000000001', array['22250000-0000-4000-8000-000000000001'::uuid]);
  exception when insufficient_privilege then
    if sqlerrm not like '%function menu_live_line_counts%' then raise exception 'R2 authenticated: refused by something else: %', sqlerrm; end if;
    raise notice 'PASS R2 authenticated is refused';
    return;
  end;
  raise exception 'R2: authenticated called menu_live_line_counts';
end $$;
reset role;

rollback;
