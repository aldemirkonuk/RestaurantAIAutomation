-- PR3 of the Floor Checker port (ADR 0345; plan floor-checker.md §2 PR3).
-- Migration a_floor_has_sections_seatings_visits_and_assignments adds
-- floor_sections, floor_table_sections, floor_seatings, floor_visits,
-- floor_table_assignments and floor_settings. This file proves:
--
--   T1  RLS is on and anon/authenticated hold no privilege on any of the six,
--       and each role is refused when it reads one.
--   T2  an auth.users id that is not a public.users.user_id is refused, and no
--       floor foreign key reaches auth.users.
--   T3  two open (seated or paid) seatings on one table are refused.
--   T4  a row in one house naming another house's table, section or seating is
--       refused; a hidden table may be seated.
--   T5  a visit is append-only: UPDATE, DELETE and TRUNCATE are refused, the
--       soft delete (who and when, once) is allowed.
--   T6  overlapping primary assignments of a table, and overlapping covers of
--       one assignment, are refused; touching intervals are allowed.
--   T7  seating timestamps follow state, in order, and who implies when.
--   T8  floor_settings defaults to warn 6 / late 10 / not set up, one row per
--       house, bounds 1..120 with warn below late.
--   T9  deleting a section leaves its tables in place with no section.
--   T10 deleting an account keeps the floor's history with the person nulled.
--
-- Self-asserting: every block raises on a failure (assert -> P0004, or the
-- error itself), so `psql -v ON_ERROR_STOP=1 -f` stops at the first one. Run
-- it on a database built from supabase/migrations. It must FAIL on a build
-- without that migration (T1: the tables do not exist) and PASS with it. One
-- transaction, rolled back: it leaves nothing behind.

begin;

-- Fixtures. Two houses, people in each, an id that exists only in auth.users,
-- and tables. Ids are fixed and rolled back with the rest.
create temp table fl_fx (k text primary key, v uuid not null);
insert into fl_fx (k, v) values
  ('house_a', 'f1000000-0000-4000-8000-00000000000a'),
  ('house_b', 'f1000000-0000-4000-8000-00000000000b'),
  ('a1',      'f2000000-0000-4000-8000-0000000000a1'),
  ('a2',      'f2000000-0000-4000-8000-0000000000a2'),
  ('gone',    'f2000000-0000-4000-8000-0000000000a9'),
  ('b1',      'f2000000-0000-4000-8000-0000000000b1'),
  ('auth_only', 'f2000000-0000-4000-8000-0000000000ff'),
  ('t_a1',    'f3000000-0000-4000-8000-0000000000a1'),
  ('t_a2',    'f3000000-0000-4000-8000-0000000000a2'),
  ('t_a3',    'f3000000-0000-4000-8000-0000000000a3'),
  ('t_a4',    'f3000000-0000-4000-8000-0000000000a4'),
  ('t_hidden','f3000000-0000-4000-8000-0000000000a5'),
  ('t_b1',    'f3000000-0000-4000-8000-0000000000b1');

create function pg_temp.fl(key text) returns uuid language sql stable
  as $$ select v from pg_temp.fl_fx where k = key $$;

-- Runs one statement; returns 'ok', or its SQLSTATE and constraint name.
-- A refused statement is rolled back with its subtransaction.
create function pg_temp.fl_try(q text) returns text language plpgsql as $$
declare
  st text;
  cn text;
begin
  execute q;
  return 'ok';
exception when others then
  get stacked diagnostics st = returned_sqlstate, cn = constraint_name;
  return st || coalesce(':' || nullif(cn, ''), '');
end $$;

insert into public.restaurants (id, name, slug) values
  (pg_temp.fl('house_a'), 'Floor PR3 house A', 'floor-pr3-test-house-a'),
  (pg_temp.fl('house_b'), 'Floor PR3 house B', 'floor-pr3-test-house-b');

insert into public.users (user_id, email, name, restaurant_id, role) values
  (pg_temp.fl('a1'),   'floor-pr3-a1@x.test',   'Floor A1',   pg_temp.fl('house_a'), 'staff'),
  (pg_temp.fl('a2'),   'floor-pr3-a2@x.test',   'Floor A2',   pg_temp.fl('house_a'), 'staff'),
  (pg_temp.fl('gone'), 'floor-pr3-gone@x.test', 'Floor Gone', pg_temp.fl('house_a'), 'staff'),
  (pg_temp.fl('b1'),   'floor-pr3-b1@x.test',   'Floor B1',   pg_temp.fl('house_b'), 'staff');

-- A real auth.users row whose id is no public.users.user_id (the two share no
-- ids in this deployment).
insert into auth.users (id, email) values (pg_temp.fl('auth_only'), 'floor-pr3-auth-only@x.test');

insert into public.restaurant_tables (id, restaurant_id, label, seats) values
  (pg_temp.fl('t_a1'), pg_temp.fl('house_a'), 'PR3-A1', 4),
  (pg_temp.fl('t_a2'), pg_temp.fl('house_a'), 'PR3-A2', 4),
  (pg_temp.fl('t_a3'), pg_temp.fl('house_a'), 'PR3-A3', 2),
  (pg_temp.fl('t_a4'), pg_temp.fl('house_a'), 'PR3-A4', 2),
  (pg_temp.fl('t_b1'), pg_temp.fl('house_b'), 'PR3-B1', 4);
insert into public.restaurant_tables (id, restaurant_id, label, seats, hidden_at) values
  (pg_temp.fl('t_hidden'), pg_temp.fl('house_a'), 'PR3-H', 2, now());

-- T1 RLS on; no client privilege; each client role refused at the table.
do $$
declare
  t text;
  r text;
  st text;
  msg text;
begin
  foreach t in array array['floor_sections', 'floor_table_sections', 'floor_seatings',
                           'floor_visits', 'floor_table_assignments', 'floor_settings'] loop
    assert (select c.relrowsecurity from pg_class c where c.oid = ('public.' || t)::regclass),
      format('T1 FAIL %s has row level security off', t);
    assert has_table_privilege('service_role', 'public.' || t, 'SELECT, INSERT, UPDATE'),
      format('T1 FAIL service_role cannot read and write %s', t);
    foreach r in array array['anon', 'authenticated'] loop
      assert not has_table_privilege(r, 'public.' || t,
                                     'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER'),
        format('T1 FAIL %s holds a privilege on %s', r, t);
      st := 'ok';
      msg := '';
      begin
        execute format('set local role %I', r);
        execute format('select 1 from public.%I limit 1', t);
      exception when others then
        get stacked diagnostics st = returned_sqlstate, msg = message_text;
      end;
      reset role;
      assert st = '42501' and strpos(msg, t) > 0,
        format('T1 FAIL %s reading %s was not refused for the table: %s %s', r, t, st, msg);
    end loop;
  end loop;
end $$;

-- T2 actor FKs go to public.users: an auth.users-only id is refused on every
-- actor column tried, and no floor FK points at auth.users.
do $$
declare
  r text;
begin
  assert not exists (
    select 1 from pg_constraint c join pg_class k on k.oid = c.conrelid
     where c.contype = 'f' and c.confrelid = 'auth.users'::regclass
       and k.relnamespace = 'public'::regnamespace and k.relname like 'floor\_%'),
    'T2 FAIL a floor foreign key points at auth.users';

  r := pg_temp.fl_try(format(
    'insert into public.floor_seatings (restaurant_id, table_id, seated_by) values (%L, %L, %L)',
    pg_temp.fl('house_a'), pg_temp.fl('t_a1'), pg_temp.fl('auth_only')));
  assert r = '23503:floor_seatings_seated_by_fkey', format('T2 FAIL seated_by took an auth.users id: %s', r);

  r := pg_temp.fl_try(format(
    'insert into public.floor_seatings (restaurant_id, table_id, waiter_id) values (%L, %L, %L)',
    pg_temp.fl('house_a'), pg_temp.fl('t_a1'), pg_temp.fl('auth_only')));
  assert r = '23503:floor_seatings_waiter_id_fkey', format('T2 FAIL waiter_id took an auth.users id: %s', r);

  r := pg_temp.fl_try(format(
    'insert into public.floor_table_assignments (restaurant_id, table_id, user_id) values (%L, %L, %L)',
    pg_temp.fl('house_a'), pg_temp.fl('t_a1'), pg_temp.fl('auth_only')));
  assert r = '23503:floor_table_assignments_user_id_fkey', format('T2 FAIL assignment user_id took an auth.users id: %s', r);

  r := pg_temp.fl_try(format(
    'insert into public.floor_sections (restaurant_id, name, created_by) values (%L, %L, %L)',
    pg_temp.fl('house_a'), 'Terrace', pg_temp.fl('auth_only')));
  assert r = '23503:floor_sections_created_by_fkey', format('T2 FAIL created_by took an auth.users id: %s', r);

  r := pg_temp.fl_try(format(
    'insert into public.floor_settings (restaurant_id, updated_by) values (%L, %L)',
    pg_temp.fl('house_b'), pg_temp.fl('auth_only')));
  assert r = '23503:floor_settings_updated_by_fkey', format('T2 FAIL updated_by took an auth.users id: %s', r);

  -- The same seating with a public.users id is accepted (the refusal above is
  -- the id, not the row), and a visit by the auth.users-only id is refused.
  r := pg_temp.fl_try(format(
    'insert into public.floor_seatings (restaurant_id, table_id, seated_by, waiter_id) values (%L, %L, %L, %L)',
    pg_temp.fl('house_a'), pg_temp.fl('t_a2'), pg_temp.fl('a1'), pg_temp.fl('a1')));
  assert r = 'ok', format('T2 FAIL a seating by a public.users id was refused: %s', r);

  r := pg_temp.fl_try(format(
    'insert into public.floor_visits (restaurant_id, seating_id, visited_by)
       select %L, s.id, %L from public.floor_seatings s where s.table_id = %L',
    pg_temp.fl('house_a'), pg_temp.fl('auth_only'), pg_temp.fl('t_a2')));
  assert r = '23503:floor_visits_visited_by_fkey', format('T2 FAIL visited_by took an auth.users id: %s', r);
end $$;

-- T3 at most one open seating per table; paid is still open; left frees it.
do $$
declare
  r text;
  s1 uuid;
  ins text := format(
    'insert into public.floor_seatings (restaurant_id, table_id, seated_by) values (%L, %L, %L)',
    pg_temp.fl('house_a'), pg_temp.fl('t_a1'), pg_temp.fl('a2'));
begin
  insert into public.floor_seatings (restaurant_id, table_id, seated_by, waiter_id)
  values (pg_temp.fl('house_a'), pg_temp.fl('t_a1'), pg_temp.fl('a1'), pg_temp.fl('a1'))
  returning id into s1;

  r := pg_temp.fl_try(ins);
  assert r = '23505:floor_seatings_one_open_per_table', format('T3 FAIL a second seated party was accepted: %s', r);

  update public.floor_seatings set state = 'paid', paid_at = now(), paid_by = pg_temp.fl('a1') where id = s1;
  r := pg_temp.fl_try(ins);
  assert r = '23505:floor_seatings_one_open_per_table', format('T3 FAIL a party was seated over a paid one: %s', r);

  update public.floor_seatings set state = 'left', left_at = now(), left_by = pg_temp.fl('a1') where id = s1;
  r := pg_temp.fl_try(ins);
  assert r = 'ok', format('T3 FAIL the table stayed taken after its party left: %s', r);
  assert (select count(*) from public.floor_seatings where table_id = pg_temp.fl('t_a1')) = 2,
    'T3 FAIL the table does not hold its left seating and its new one';
end $$;

-- T4 same-house keys on every table reference; a hidden table may be seated.
do $$
declare
  r text;
  sec_a uuid;
  sec_b uuid;
  seat_b uuid;
begin
  r := pg_temp.fl_try(format(
    'insert into public.floor_seatings (restaurant_id, table_id, seated_by) values (%L, %L, %L)',
    pg_temp.fl('house_a'), pg_temp.fl('t_b1'), pg_temp.fl('a1')));
  assert r = '23503:floor_seatings_table_same_house', format('T4 FAIL house A seated house B''s table: %s', r);

  r := pg_temp.fl_try(format(
    'insert into public.floor_table_assignments (restaurant_id, table_id, user_id) values (%L, %L, %L)',
    pg_temp.fl('house_a'), pg_temp.fl('t_b1'), pg_temp.fl('a1')));
  assert r = '23503:floor_table_assignments_table_same_house', format('T4 FAIL house A assigned house B''s table: %s', r);

  insert into public.floor_sections (restaurant_id, name, created_by)
  values (pg_temp.fl('house_a'), 'Garden', pg_temp.fl('a1')) returning id into sec_a;
  insert into public.floor_sections (restaurant_id, name, created_by)
  values (pg_temp.fl('house_b'), 'Garden', pg_temp.fl('b1')) returning id into sec_b;

  r := pg_temp.fl_try(format(
    'insert into public.floor_table_sections (table_id, restaurant_id, section_id) values (%L, %L, %L)',
    pg_temp.fl('t_b1'), pg_temp.fl('house_a'), sec_a));
  assert r = '23503:floor_table_sections_table_same_house', format('T4 FAIL house A sectioned house B''s table: %s', r);

  r := pg_temp.fl_try(format(
    'insert into public.floor_table_sections (table_id, restaurant_id, section_id) values (%L, %L, %L)',
    pg_temp.fl('t_a3'), pg_temp.fl('house_a'), sec_b));
  assert r = '23503:floor_table_sections_section_same_house', format('T4 FAIL a table took another house''s section: %s', r);

  insert into public.floor_seatings (restaurant_id, table_id, seated_by)
  values (pg_temp.fl('house_b'), pg_temp.fl('t_b1'), pg_temp.fl('b1')) returning id into seat_b;
  r := pg_temp.fl_try(format(
    'insert into public.floor_visits (restaurant_id, seating_id, visited_by) values (%L, %L, %L)',
    pg_temp.fl('house_a'), seat_b, pg_temp.fl('a1')));
  assert r = '23503:floor_visits_seating_same_house', format('T4 FAIL house A visited house B''s seating: %s', r);

  -- Positive controls: the same rows inside one house are accepted.
  r := pg_temp.fl_try(format(
    'insert into public.floor_table_sections (table_id, restaurant_id, section_id, set_by) values (%L, %L, %L, %L)',
    pg_temp.fl('t_a3'), pg_temp.fl('house_a'), sec_a, pg_temp.fl('a1')));
  assert r = 'ok', format('T4 FAIL a table could not join its own house''s section: %s', r);
  r := pg_temp.fl_try(format(
    'insert into public.floor_table_sections (table_id, restaurant_id, section_id) values (%L, %L, %L)',
    pg_temp.fl('t_a3'), pg_temp.fl('house_a'), sec_a));
  assert r = '23505:floor_table_sections_pkey', format('T4 FAIL a table sat in two sections: %s', r);
  -- Hidden tables are allowed (plan PR3; ADR 0347 D8 keeps them off figures).
  r := pg_temp.fl_try(format(
    'insert into public.floor_seatings (restaurant_id, table_id, seated_by) values (%L, %L, %L)',
    pg_temp.fl('house_a'), pg_temp.fl('t_hidden'), pg_temp.fl('a1')));
  assert r = 'ok', format('T4 FAIL a hidden table could not be seated: %s', r);
end $$;

-- T5 a visit is append-only; the soft delete is the one change allowed.
do $$
declare
  r text;
  seat uuid;
  v uuid;
  row_after public.floor_visits;
begin
  select id into seat from public.floor_seatings
   where table_id = pg_temp.fl('t_a2') and state <> 'left';
  insert into public.floor_visits (restaurant_id, seating_id, visited_by)
  values (pg_temp.fl('house_a'), seat, pg_temp.fl('a1')) returning id into v;

  r := pg_temp.fl_try(format('update public.floor_visits set visited_at = visited_at - interval ''5 minutes'' where id = %L', v));
  assert r = '23001', format('T5 FAIL a visit''s time was changed: %s', r);
  r := pg_temp.fl_try(format('update public.floor_visits set visited_by = %L where id = %L', pg_temp.fl('a2'), v));
  assert r = '23001', format('T5 FAIL a visit was re-attributed: %s', r);
  r := pg_temp.fl_try(format('update public.floor_visits set visited_by = null where id = %L', v));
  assert r = '23001', format('T5 FAIL a direct UPDATE un-attributed a visit: %s', r);
  r := pg_temp.fl_try(format('delete from public.floor_visits where id = %L', v));
  assert r = '23001', format('T5 FAIL a visit was hard-deleted: %s', r);
  r := pg_temp.fl_try('truncate public.floor_visits');
  assert r = '23001', format('T5 FAIL floor_visits was truncated: %s', r);

  -- Written by nobody, or written already deleted: refused.
  r := pg_temp.fl_try(format(
    'insert into public.floor_visits (restaurant_id, seating_id) values (%L, %L)', pg_temp.fl('house_a'), seat));
  assert r = '23502', format('T5 FAIL a visit by nobody was written: %s', r);
  r := pg_temp.fl_try(format(
    'insert into public.floor_visits (restaurant_id, seating_id, visited_by, deleted_at, deleted_by) values (%L, %L, %L, now(), %L)',
    pg_temp.fl('house_a'), seat, pg_temp.fl('a1'), pg_temp.fl('a1')));
  assert r = '23514', format('T5 FAIL a visit was written already deleted: %s', r);

  -- A soft delete without who, or one that smuggles another change: refused.
  r := pg_temp.fl_try(format('update public.floor_visits set deleted_at = now() where id = %L', v));
  assert r = '23001', format('T5 FAIL a soft delete without who was accepted: %s', r);
  r := pg_temp.fl_try(format(
    'update public.floor_visits set deleted_at = now(), deleted_by = %L, visited_at = visited_at - interval ''1 minute'' where id = %L',
    pg_temp.fl('a2'), v));
  assert r = '23001', format('T5 FAIL a soft delete carried another change: %s', r);

  -- The soft delete: allowed, once.
  r := pg_temp.fl_try(format('update public.floor_visits set deleted_at = now(), deleted_by = %L where id = %L', pg_temp.fl('a2'), v));
  assert r = 'ok', format('T5 FAIL the soft delete was refused: %s', r);
  select * into row_after from public.floor_visits where id = v;
  assert row_after.deleted_at is not null and row_after.deleted_by = pg_temp.fl('a2')
     and row_after.visited_by = pg_temp.fl('a1'),
    'T5 FAIL the soft-deleted visit does not keep who visited, who deleted and when';
  r := pg_temp.fl_try(format('update public.floor_visits set deleted_at = null, deleted_by = null where id = %L', v));
  assert r = '23001', format('T5 FAIL a soft delete was undone: %s', r);
  r := pg_temp.fl_try(format('update public.floor_visits set deleted_by = %L where id = %L', pg_temp.fl('a1'), v));
  assert r = '23001', format('T5 FAIL a soft delete was re-attributed: %s', r);

  -- Nobody holds DELETE or TRUNCATE, service_role included.
  assert not has_table_privilege('service_role', 'public.floor_visits', 'DELETE')
     and not has_table_privilege('service_role', 'public.floor_visits', 'TRUNCATE'),
    'T5 FAIL service_role may DELETE or TRUNCATE floor_visits';
end $$;

-- T6 no overlapping primary per table; no overlapping cover per assignment.
do $$
declare
  r text;
  p1 uuid;
  p2 uuid;
  c1 uuid;
  h uuid := pg_temp.fl('house_a');
  t uuid := pg_temp.fl('t_a1');
  ins text := 'insert into public.floor_table_assignments (restaurant_id, table_id, user_id, kind, covers_assignment_id, valid_from, valid_until) values (%L, %L, %L, %L, %L, %L, %L)';
begin
  insert into public.floor_table_assignments (restaurant_id, table_id, user_id, valid_from, assigned_by)
  values (h, t, pg_temp.fl('a1'), '2026-10-31 18:00+00', pg_temp.fl('a2')) returning id into p1;

  r := pg_temp.fl_try(format(ins, h, t, pg_temp.fl('a2'), 'primary', null, '2026-10-31 19:00+00', null));
  assert r = '23P01', format('T6 FAIL a second open primary was accepted on the table: %s', r);
  r := pg_temp.fl_try(format(ins, h, t, pg_temp.fl('a2'), 'primary', null, '2026-10-31 17:00+00', '2026-10-31 18:30+00'));
  assert r = '23P01', format('T6 FAIL a primary overlapping the start was accepted: %s', r);
  r := pg_temp.fl_try(format(ins, h, t, pg_temp.fl('a2'), 'primary', null, '2026-10-31 17:00+00', '2026-10-31 18:00+00'));
  assert r = 'ok', format('T6 FAIL a primary ending as the next begins was refused: %s', r);
  r := pg_temp.fl_try(format(ins, h, pg_temp.fl('t_a2'), pg_temp.fl('a2'), 'primary', null, '2026-10-31 19:00+00', null));
  assert r = 'ok', format('T6 FAIL another table''s primary was refused: %s', r);

  -- Ending p1 frees the table from then on; an UPDATE is checked too.
  update public.floor_table_assignments
     set valid_until = '2026-10-31 20:00+00', ended_by = pg_temp.fl('a1') where id = p1;
  insert into public.floor_table_assignments (restaurant_id, table_id, user_id, valid_from)
  values (h, t, pg_temp.fl('a2'), '2026-10-31 20:00+00') returning id into p2;
  r := pg_temp.fl_try(format(
    'update public.floor_table_assignments set valid_from = %L where id = %L', '2026-10-31 19:59+00', p2));
  assert r = '23P01', format('T6 FAIL an UPDATE moved a primary over another: %s', r);

  -- Covers (pick 3): one cover at a time per assignment.
  insert into public.floor_table_assignments (restaurant_id, table_id, user_id, kind, covers_assignment_id, valid_from, valid_until)
  values (h, t, pg_temp.fl('a1'), 'cover', p2, '2026-10-31 20:30+00', '2026-10-31 20:45+00') returning id into c1;
  r := pg_temp.fl_try(format(ins, h, t, pg_temp.fl('gone'), 'cover', p2, '2026-10-31 20:40+00', '2026-10-31 20:50+00'));
  assert r = '23P01', format('T6 FAIL two covers of one assignment overlapped: %s', r);
  r := pg_temp.fl_try(format(ins, h, t, pg_temp.fl('gone'), 'cover', p2, '2026-10-31 20:45+00', '2026-10-31 21:00+00'));
  assert r = 'ok', format('T6 FAIL a second break after the first was refused: %s', r);
  r := pg_temp.fl_try(format(ins, h, t, pg_temp.fl('a2'), 'cover', c1, '2026-10-31 20:31+00', '2026-10-31 20:32+00'));
  assert r = '23514', format('T6 FAIL a cover of a cover was accepted: %s', r);
  r := pg_temp.fl_try(format(ins, h, t, pg_temp.fl('a2'), 'cover', null, '2026-10-31 22:00+00', null));
  assert r = '23514:floor_table_assignments_cover_names_what_it_covers', format('T6 FAIL a cover of nothing was accepted: %s', r);
  r := pg_temp.fl_try(format(ins, h, pg_temp.fl('t_a3'), pg_temp.fl('a2'), 'primary', p2, '2026-10-31 22:00+00', null));
  assert r = '23514:floor_table_assignments_cover_names_what_it_covers', format('T6 FAIL a primary that covers was accepted: %s', r);
  r := pg_temp.fl_try(format(ins, h, pg_temp.fl('t_a2'), pg_temp.fl('a1'), 'cover', p2, '2026-10-31 21:30+00', null));
  assert r = '23503:floor_table_assignments_cover_same_table', format('T6 FAIL a cover on another table was accepted: %s', r);
  r := pg_temp.fl_try(format(ins, h, pg_temp.fl('t_a3'), pg_temp.fl('a2'), 'primary', null, '2026-10-31 22:00+00', '2026-10-31 22:00+00'));
  assert r = '23514:floor_table_assignments_interval_forward', format('T6 FAIL an empty interval was accepted: %s', r);
end $$;

-- T7 timestamps follow state; in order; who implies when.
do $$
declare
  r text;
  s uuid;
  h uuid := pg_temp.fl('house_a');
  t uuid := pg_temp.fl('t_a3');
  ins text := 'insert into public.floor_seatings (restaurant_id, table_id, state, seated_at, paid_at, paid_by, left_at, party_size) values (%L, %L, %L, %L, %L, %L, %L, %L)';
  t0 timestamptz := '2026-10-31 19:00+00';
begin
  r := pg_temp.fl_try(format(ins, h, t, 'seated', t0, t0 + interval '20 minutes', null, null, null));
  assert r = '23514:floor_seatings_state_follows_timestamps', format('T7 FAIL seated with paid_at: %s', r);
  r := pg_temp.fl_try(format(ins, h, t, 'seated', t0, null, null, t0 + interval '30 minutes', null));
  assert r = '23514:floor_seatings_state_follows_timestamps', format('T7 FAIL seated with left_at: %s', r);
  r := pg_temp.fl_try(format(ins, h, t, 'paid', t0, null, null, null, null));
  assert r = '23514:floor_seatings_state_follows_timestamps', format('T7 FAIL paid without paid_at: %s', r);
  r := pg_temp.fl_try(format(ins, h, t, 'paid', t0, t0 + interval '20 minutes', null, t0 + interval '30 minutes', null));
  assert r = '23514:floor_seatings_state_follows_timestamps', format('T7 FAIL paid with left_at: %s', r);
  r := pg_temp.fl_try(format(ins, h, t, 'left', t0, null, null, null, null));
  assert r = '23514:floor_seatings_state_follows_timestamps', format('T7 FAIL left without left_at: %s', r);
  r := pg_temp.fl_try(format(ins, h, t, 'gone', t0, null, null, null, null));
  assert r like '23514:floor_seatings_state_%', format('T7 FAIL an unknown state was accepted: %s', r);
  r := pg_temp.fl_try(format(ins, h, t, 'paid', t0, t0 - interval '1 minute', null, null, null));
  assert r = '23514:floor_seatings_timestamps_in_order', format('T7 FAIL paid before seated: %s', r);
  r := pg_temp.fl_try(format(ins, h, t, 'left', t0, t0 + interval '20 minutes', null, t0 + interval '10 minutes', null));
  assert r = '23514:floor_seatings_timestamps_in_order', format('T7 FAIL left before paid: %s', r);
  r := pg_temp.fl_try(format(ins, h, t, 'seated', t0, null, pg_temp.fl('a1'), null, null));
  assert r = '23514:floor_seatings_actor_has_a_time', format('T7 FAIL paid_by without paid_at: %s', r);
  r := pg_temp.fl_try(format(ins, h, t, 'seated', t0, null, null, null, 0));
  assert r = '23514:floor_seatings_party_size_positive', format('T7 FAIL a party of 0: %s', r);

  -- Accepted: a whole night, and the Paid undo (ADR 0347 D7).
  r := pg_temp.fl_try(format(ins, h, t, 'left', t0, t0 + interval '50 minutes', null, t0 + interval '60 minutes', 3));
  assert r = 'ok', format('T7 FAIL a seated-paid-left night was refused: %s', r);
  insert into public.floor_seatings (restaurant_id, table_id, seated_at, waiter_id)
  values (h, t, t0 + interval '70 minutes', pg_temp.fl('a1')) returning id into s;
  update public.floor_seatings set state = 'paid', paid_at = t0 + interval '90 minutes' where id = s;
  r := pg_temp.fl_try(format(
    'update public.floor_seatings set state = %L, paid_at = null, paid_by = null, paid_undone_at = %L, paid_undone_by = %L where id = %L',
    'seated', t0 + interval '91 minutes', pg_temp.fl('a1'), s));
  assert r = 'ok', format('T7 FAIL the Paid undo was refused: %s', r);
  r := pg_temp.fl_try(format('update public.floor_seatings set paid_at = %L where id = %L', t0 + interval '95 minutes', s));
  assert r = '23514:floor_seatings_state_follows_timestamps', format('T7 FAIL a seated seating took a paid_at: %s', r);
end $$;

-- T8 settings: defaults, one row per house, the checker's bounds.
do $$
declare
  r text;
  st public.floor_settings;
  h uuid := pg_temp.fl('house_a');
begin
  insert into public.floor_settings (restaurant_id) values (h) returning * into st;
  assert st.warn_after_min = 6 and st.late_after_min = 10 and st.setup_complete = false,
    format('T8 FAIL defaults are warn %s late %s setup %s, expected 6, 10, false', st.warn_after_min, st.late_after_min, st.setup_complete);
  r := pg_temp.fl_try(format('insert into public.floor_settings (restaurant_id) values (%L)', h));
  assert r = '23505:floor_settings_pkey', format('T8 FAIL a house took two settings rows: %s', r);
  r := pg_temp.fl_try(format('update public.floor_settings set warn_after_min = 10 where restaurant_id = %L', h));
  assert r = '23514:floor_settings_minutes_in_range', format('T8 FAIL warn equal to late was accepted: %s', r);
  r := pg_temp.fl_try(format('update public.floor_settings set warn_after_min = 0 where restaurant_id = %L', h));
  assert r = '23514:floor_settings_minutes_in_range', format('T8 FAIL warn 0 was accepted: %s', r);
  r := pg_temp.fl_try(format('update public.floor_settings set late_after_min = 121 where restaurant_id = %L', h));
  assert r = '23514:floor_settings_minutes_in_range', format('T8 FAIL late 121 was accepted: %s', r);
  r := pg_temp.fl_try(format(
    'update public.floor_settings set warn_after_min = 8, late_after_min = 12, setup_complete = true where restaurant_id = %L', h));
  assert r = 'ok', format('T8 FAIL a set-up house could not save 8 and 12: %s', r);
end $$;

-- T9 deleting a section leaves its tables placed, with no section.
do $$
declare
  r text;
  sec uuid;
begin
  select section_id into sec from public.floor_table_sections where table_id = pg_temp.fl('t_a3');
  assert sec is not null, 'T9 FAIL the T4 fixture link is missing';
  r := pg_temp.fl_try(format('delete from public.floor_sections where id = %L', sec));
  assert r = 'ok', format('T9 FAIL a section with a table in it could not be deleted: %s', r);
  assert not exists (select 1 from public.floor_table_sections where table_id = pg_temp.fl('t_a3')),
    'T9 FAIL the table kept a link to a deleted section';
  assert exists (select 1 from public.restaurant_tables where id = pg_temp.fl('t_a3')),
    'T9 FAIL deleting a section removed its table';
end $$;

-- T10 deleting an account keeps the floor's history, the person's id gone
-- (ADR 0242:18), including the append-only visits.
do $$
declare
  r text;
  h uuid := pg_temp.fl('house_a');
  g uuid := pg_temp.fl('gone');
  s uuid;
  v1 uuid;
  v2 uuid;
begin
  insert into public.floor_seatings (restaurant_id, table_id, seated_by, waiter_id)
  values (h, pg_temp.fl('t_a4'), g, g) returning id into s;
  insert into public.floor_visits (restaurant_id, seating_id, visited_by) values (h, s, g) returning id into v1;
  insert into public.floor_visits (restaurant_id, seating_id, visited_by) values (h, s, pg_temp.fl('a1')) returning id into v2;
  update public.floor_visits set deleted_at = now(), deleted_by = g where id = v2;
  update public.floor_settings set updated_by = g where restaurant_id = h;

  r := pg_temp.fl_try(format('delete from public.users where user_id = %L', g));
  assert r = 'ok', format('T10 FAIL an account with floor history could not be deleted: %s', r);

  assert (select seated_by is null and waiter_id is null from public.floor_seatings where id = s),
    'T10 FAIL the seating lost or kept its person wrongly';
  assert (select visited_by is null and deleted_at is null from public.floor_visits where id = v1),
    'T10 FAIL the visit was not kept with its visitor nulled';
  assert (select visited_by = pg_temp.fl('a1') and deleted_at is not null and deleted_by is null
            from public.floor_visits where id = v2),
    'T10 FAIL the soft-deleted visit did not keep its when with its deleter nulled';
  assert exists (select 1 from public.floor_table_assignments where user_id is null and kind = 'cover'),
    'T10 FAIL the deleted person''s cover assignments were not kept';
end $$;

rollback;
