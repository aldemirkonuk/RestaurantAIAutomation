-- r113 invoices-r113-g7: floor_seating_checks. SC1 a pair inserts once
-- (the second ON CONFLICT DO NOTHING inserts 0 rows); SC2 a second check at
-- the same seating is its own pair; SC3 a seating cannot pair with another
-- house's check (23503); SC4 the browser roles hold no grant. Rolled back.

begin;

do $$
declare
  h uuid := 'a0113700-0000-4000-8000-000000000001';
  h2 uuid := 'a0113700-0000-4000-8000-000000000002';
  t1 uuid;
  s1 uuid;
  c1 uuid;
  c2 uuid;
  cx uuid;
  n int;
  code text;
begin
  insert into public.restaurants (id, name, slug) values
    (h, 'SC house', 'sc-house'), (h2, 'SC other', 'sc-other');
  insert into public.restaurant_tables (restaurant_id, label, seats) values (h, 'T1', 4) returning id into t1;
  insert into public.floor_seatings (restaurant_id, table_id) values (h, t1) returning id into s1;
  insert into public.pos_checks (restaurant_id, source, external_check_id, opened_at, closed_at)
    values (h, 'simpos', 'SC-1', now(), now()) returning id into c1;
  insert into public.pos_checks (restaurant_id, source, external_check_id, opened_at, closed_at)
    values (h, 'simpos', 'SC-2', now(), now()) returning id into c2;
  insert into public.pos_checks (restaurant_id, source, external_check_id, opened_at, closed_at)
    values (h2, 'simpos', 'SC-X', now(), now()) returning id into cx;

  insert into public.floor_seating_checks (seating_id, check_id, restaurant_id)
    values (s1, c1, h) on conflict (seating_id, check_id) do nothing;
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'SC1: the first pair inserts, got %', n; end if;
  insert into public.floor_seating_checks (seating_id, check_id, restaurant_id)
    values (s1, c1, h) on conflict (seating_id, check_id) do nothing;
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'SC1: the same pair inserts nothing the second time, got %', n; end if;

  insert into public.floor_seating_checks (seating_id, check_id, restaurant_id)
    values (s1, c2, h) on conflict (seating_id, check_id) do nothing;
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'SC2: the split bill''s second check is its own pair, got %', n; end if;

  begin
    insert into public.floor_seating_checks (seating_id, check_id, restaurant_id) values (s1, cx, h);
    code := 'none';
  exception when others then code := sqlstate; end;
  if code <> '23503' then raise exception 'SC3: another house''s check cannot pair, got %', code; end if;
  begin
    insert into public.floor_seating_checks (seating_id, check_id, restaurant_id) values (s1, cx, h2);
    code := 'none';
  exception when others then code := sqlstate; end;
  if code <> '23503' then raise exception 'SC3: a seating cannot be claimed by another house, got %', code; end if;

  if has_table_privilege('authenticated', 'public.floor_seating_checks', 'SELECT')
     or has_table_privilege('anon', 'public.floor_seating_checks', 'INSERT') then
    raise exception 'SC4: the browser roles hold no grant on the pairs';
  end if;
end $$;

select 'a_closed_till_check_marks_its_seating_paid: all assertions passed' as result;

rollback;
