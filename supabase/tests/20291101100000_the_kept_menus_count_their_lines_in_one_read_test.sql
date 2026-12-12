-- r114 menu-g5: menu_live_line_counts counts one house's live lines per menu,
-- and only the gateway's role may execute it. Privilege reads only (no denied
-- call is attempted: the local supabase/postgres 17.6.1.106 image crashes on
-- an EXECUTE denial). Runs inside a transaction it rolls back.

begin;
do $$
declare
  f constant text := 'public.menu_live_line_counts(uuid, uuid[])';
  h1 constant uuid := '11111111-0000-0000-0000-000000000001';
  h2 constant uuid := '11111111-0000-0000-0000-000000000002';
  m1 constant uuid := '22222222-0000-0000-0000-000000000001';
  m2 constant uuid := '22222222-0000-0000-0000-000000000002';
  m3 constant uuid := '22222222-0000-0000-0000-000000000003';
  mx constant uuid := '22222222-0000-0000-0000-000000000009';
  n bigint;
begin
  insert into public.restaurants (id, name, slug) values (h1, 'House one', 'r114-g5-one'), (h2, 'House two', 'r114-g5-two');
  insert into public.restaurant_menus (id, restaurant_id, name) values
    (m1, h1, 'Week 1'), (m2, h1, 'Week 2'), (m3, h1, 'Week 3'), (mx, h2, 'Other house');
  -- m1: 3 live + 2 discarded; m2: 1 live; m3: only discarded; mx: other house, 4 live.
  insert into public.menu_items (restaurant_id, menu_id, name, status)
  select h1, m1, 'a' || g, 'approved' from generate_series(1, 2) g
  union all select h1, m1, 'f', 'flagged'
  union all select h1, m1, 'd' || g, 'discarded' from generate_series(1, 2) g
  union all select h1, m2, 'b', 'in_review'
  union all select h1, m3, 'x', 'discarded'
  union all select h2, mx, 'o' || g, 'approved' from generate_series(1, 4) g;

  -- C1: live lines per menu, discarded left out.
  select live into n from public.menu_live_line_counts(h1, array[m1, m2, m3]) where menu_id = m1;
  if n is distinct from 3 then raise exception 'C1: m1 expected 3 live lines, got %', n; end if;
  select live into n from public.menu_live_line_counts(h1, array[m1, m2, m3]) where menu_id = m2;
  if n is distinct from 1 then raise exception 'C1: m2 expected 1 live line, got %', n; end if;
  raise notice 'PASS C1 live lines per menu, discarded left out';

  -- C2: a menu whose lines are all discarded returns no row.
  if exists (select 1 from public.menu_live_line_counts(h1, array[m1, m2, m3]) where menu_id = m3) then
    raise exception 'C2: m3 (all discarded) returned a row';
  end if;
  raise notice 'PASS C2 all-discarded menu returns no row';

  -- C3: another house's menu id passed in is not counted.
  if exists (select 1 from public.menu_live_line_counts(h1, array[m1, mx]) where menu_id = mx) then
    raise exception 'C3: another house''s menu was counted';
  end if;
  raise notice 'PASS C3 another house''s menu is not counted';

  -- C4: only the ids asked for come back.
  if (select count(*) from public.menu_live_line_counts(h1, array[m2])) <> 1 then
    raise exception 'C4: rows for menus not asked for';
  end if;
  raise notice 'PASS C4 only the menus asked for';

  -- G1: no browser role may execute it, PUBLIC included.
  if has_function_privilege('anon', f, 'EXECUTE') then raise exception 'G1: anon can execute'; end if;
  if has_function_privilege('authenticated', f, 'EXECUTE') then raise exception 'G1: authenticated can execute'; end if;
  if exists (select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
              where p.oid = f::regprocedure and a.grantee = 0 and a.privilege_type = 'EXECUTE') then
    raise exception 'G1: PUBLIC still holds EXECUTE';
  end if;
  -- G2: the gateway's role can.
  if not has_function_privilege('service_role', f, 'EXECUTE') then raise exception 'G2: service_role cannot execute'; end if;
  -- G3: SECURITY INVOKER and STABLE.
  if (select prosecdef from pg_proc where oid = f::regprocedure) then raise exception 'G3: SECURITY DEFINER'; end if;
  if (select provolatile from pg_proc where oid = f::regprocedure) <> 's' then raise exception 'G3: not STABLE'; end if;
  raise notice 'PASS G1-G3 gateway only, invoker, stable';
end $$;
rollback;
