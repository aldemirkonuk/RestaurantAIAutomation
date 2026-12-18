-- restaurant_menus.reread_started_at / reread_outcome (r115 menu-r115-3).
-- FAILS on a build without the migration and PASSES with it. The claim and the
-- ending below are the statements the gateway sends (rereadMissedPages and
-- runReread in menus.service.ts, #3123), run as its role. A change there has to
-- be made here too. One transaction, rolled back.

begin;

insert into public.restaurants (id, name, slug) values
  ('11160000-0000-4000-8000-000000000001', 'House one', 'r115-reread-one'),
  ('11160000-0000-4000-8000-000000000002', 'House two', 'r115-reread-two');
insert into public.restaurant_menus (id, restaurant_id, name, status, read_state) values
  ('22260000-0000-4000-8000-000000000001', '11160000-0000-4000-8000-000000000001', 'Draft', 'draft', 'done'),
  ('22260000-0000-4000-8000-000000000002', '11160000-0000-4000-8000-000000000002', 'Other house', 'draft', 'done'),
  ('22260000-0000-4000-8000-000000000003', '11160000-0000-4000-8000-000000000001', 'Current', 'active', 'done'),
  ('22260000-0000-4000-8000-000000000004', '11160000-0000-4000-8000-000000000001', 'Still reading', 'draft', 'reading');

-- A1 both columns may be empty and start empty: a menu from before the
-- migration says nothing about a re-read.
do $$
declare n int;
begin
  select count(*) into n from information_schema.columns
   where table_schema = 'public' and table_name = 'restaurant_menus'
     and (column_name, data_type) in (('reread_started_at', 'timestamp with time zone'), ('reread_outcome', 'jsonb'))
     and is_nullable = 'YES' and column_default is null;
  if n <> 2 then raise exception 'A1: expected 2 nullable columns with no default, got %', n; end if;
  execute 'select count(*) from public.restaurant_menus where reread_started_at is not null or reread_outcome is not null' into n;
  if n <> 0 then raise exception 'A1: % menus start with a re-read', n; end if;
  raise notice 'PASS A1 columns';
end $$;

-- A2 an outcome is an object or nothing.
do $$
declare bad text;
begin
  foreach bad in array array['[]', '"done"', '3', 'true', 'null'] loop
    begin
      update public.restaurant_menus set reread_outcome = bad::jsonb where id = '22260000-0000-4000-8000-000000000001';
    exception when check_violation then continue;
    end;
    raise exception 'A2: an outcome of % was kept', bad;
  end loop;
  update public.restaurant_menus set reread_outcome = '{"state":"failed"}' where id = '22260000-0000-4000-8000-000000000001';
  update public.restaurant_menus set reread_outcome = null where id = '22260000-0000-4000-8000-000000000001';
  raise notice 'PASS A2 outcome shape';
end $$;

-- The platform gives service_role its table rights; plain Postgres does not.
grant select, update on public.restaurant_menus to service_role;

create function pg_temp.claim(p_menu uuid, p_house uuid, p_at timestamptz) returns int language plpgsql as $$
declare n int;
begin
  update public.restaurant_menus set reread_started_at = p_at
   where id = p_menu and restaurant_id = p_house and status = 'draft' and read_state = 'done'
     and (reread_started_at is null or reread_started_at < p_at - interval '30 minutes');
  get diagnostics n = row_count;
  return n;
end $$;
create function pg_temp.finish(p_menu uuid, p_house uuid, p_at timestamptz, p_outcome jsonb) returns int language plpgsql as $$
declare n int;
begin
  update public.restaurant_menus set reread_started_at = null, reread_outcome = p_outcome
   where id = p_menu and restaurant_id = p_house and reread_started_at = p_at;
  get diagnostics n = row_count;
  return n;
end $$;

set local role service_role;
do $$
declare
  h1 constant uuid := '11160000-0000-4000-8000-000000000001';
  h2 constant uuid := '11160000-0000-4000-8000-000000000002';
  m1 constant uuid := '22260000-0000-4000-8000-000000000001';
  m2 constant uuid := '22260000-0000-4000-8000-000000000002';
  t0 constant timestamptz := '2026-12-15T10:00:00.123Z';
  r record;
begin
  -- A3 tenancy: this role sees every house's menus (control), so the house in
  -- the statement is what keeps another house's menu id from being claimed.
  if not exists (select 1 from public.restaurant_menus where id = m2) then
    raise exception 'A3 control: service_role does not see the other house''s menu';
  end if;
  if pg_temp.claim(m2, h1, t0) <> 0 then raise exception 'A3: house one claimed house two''s menu'; end if;
  if (select reread_started_at from public.restaurant_menus where id = m2) is not null then
    raise exception 'A3: house two''s menu was marked';
  end if;

  -- A4 one call wins; a start older than half an hour may be taken over.
  if pg_temp.claim(m1, h1, t0) <> 1 then raise exception 'A4: the first claim did not win'; end if;
  if pg_temp.claim(m1, h1, t0 + interval '30 minutes') <> 0 then raise exception 'A4: a running re-read was claimed again'; end if;
  if pg_temp.claim(m1, h1, t0 + interval '31 minutes') <> 1 then raise exception 'A4: a dead re-read was not taken over'; end if;

  -- A5 a re-read never looks like a first read: the stale-read sweep drops
  -- every line of a menu in 'reading'.
  if (select read_state from public.restaurant_menus where id = m1) <> 'done' then raise exception 'A5: read_state moved'; end if;

  -- A6 only the call that still holds it writes how it ended.
  if pg_temp.finish(m1, h1, t0, '{"state":"failed"}') <> 0 then raise exception 'A6: the replaced call wrote its end'; end if;
  if pg_temp.finish(m1, h2, t0 + interval '31 minutes', '{"state":"failed"}') <> 0 then raise exception 'A6: house two ended house one''s re-read'; end if;
  if pg_temp.finish(m1, h1, t0 + interval '31 minutes', '{"state":"done","added":2}') <> 1 then raise exception 'A6: the holder could not write its end'; end if;
  select reread_started_at, reread_outcome into r from public.restaurant_menus where id = m1;
  if r.reread_started_at is not null or r.reread_outcome ->> 'added' is distinct from '2' then raise exception 'A6: the end kept was %', r; end if;
  if pg_temp.claim(m1, h1, t0 + interval '32 minutes') <> 1 then raise exception 'A6: an ended re-read cannot run again'; end if;

  -- A7 only a finished draft is claimed.
  if pg_temp.claim('22260000-0000-4000-8000-000000000003', h1, t0) <> 0 then raise exception 'A7: a current menu was claimed'; end if;
  if pg_temp.claim('22260000-0000-4000-8000-000000000004', h1, t0) <> 0 then raise exception 'A7: a menu still reading was claimed'; end if;
  raise notice 'PASS A3-A7 claim, takeover, end, tenancy as service_role';
end $$;
reset role;

-- A8 the new columns are not handed to a browser role, and the table's RLS is on.
do $$
declare who text; col text;
begin
  foreach who in array array['anon', 'authenticated'] loop
    foreach col in array array['reread_started_at', 'reread_outcome'] loop
      if has_column_privilege(who, 'public.restaurant_menus', col, 'SELECT, UPDATE') then
        raise exception 'A8: % holds a right on %', who, col;
      end if;
    end loop;
  end loop;
  if not (select relrowsecurity from pg_class where oid = 'public.restaurant_menus'::regclass) then
    raise exception 'A8: RLS is off on restaurant_menus';
  end if;
  raise notice 'PASS A8 no browser role holds the columns';
end $$;

rollback;
