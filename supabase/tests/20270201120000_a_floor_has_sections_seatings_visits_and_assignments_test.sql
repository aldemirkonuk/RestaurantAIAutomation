-- PR3 of the Floor Checker port (ADR 0345; plan floor-checker.md §2 PR3).
-- Migration a_floor_has_sections_seatings_visits_and_assignments adds
-- floor_sections, floor_table_sections, floor_seatings, floor_visits,
-- floor_table_assignments and floor_settings. This file proves:
--
--   T1  RLS is on and anon/authenticated hold no privilege on any of the six,
--       and each role is refused when it reads one. service_role holds
--       SELECT, INSERT, UPDATE and DELETE on each, every privilege checked on
--       its own (has_table_privilege with a list is true if ANY one is held),
--       except DELETE on floor_visits, which nobody holds (T5).
--   T2  an auth.users id that is not a public.users.user_id is refused, and no
--       floor foreign key reaches auth.users.
--   T3  two open (seated or paid) seatings on one table are refused (the
--       partial unique index floor_seatings_one_open_per_table).
--   T4  a row in one house naming another house's table, section or seating is
--       refused; a hidden table may be seated; a section name made only of
--       what JS .trim() strips (spaces, tabs, newlines, U+00A0 ...) is refused.
--   T5  a visit is append-only: UPDATE, DELETE and TRUNCATE are refused (a row
--       trigger and a TRUNCATE trigger), the soft delete (who and when, once)
--       is allowed, and service_role holds no DELETE or TRUNCATE.
--   T6  overlapping primary assignments of a table, and overlapping covers of
--       one assignment, are refused; touching intervals are allowed. A cover
--       sits inside the primary it covers: one that outlives it (a), starts a
--       live cover on the next primary while the last is live (b), or begins
--       before it (c) is refused; a cover of itself (d) is refused by CHECK;
--       a row's kind and target are fixed once written (d, e, rewiring); a
--       primary's time cannot move off its covers (f). One statement cannot
--       get round these by its row order or by reusing a key: a cover listed
--       before its primary in one INSERT, inside it or outside it (g), a cover
--       of a cover listed before it (h), a covered primary's key deleted and
--       written again narrower or as a cover in one writable CTE (i, j), and
--       an id handed from one row to another (k) are each refused; a primary
--       listed before its cover is accepted. An assignment names its person: a null user_id is refused on
--       INSERT and on a direct UPDATE.
--   T7  seating timestamps follow state, in order, and who implies when;
--       leave_kind (stayed | quick_leave) only on a left seating.
--   T8  floor_settings has the interim warn 6 / late 10 / not set up, one row
--       per house, bounds 1..120 with warn below late.
--   T9  deleting a section leaves its tables in place with no section.
--   T10 deleting an account keeps the floor's history with the person nulled,
--       through the visits' and the assignments' triggers.
--   T11 the stored comments state only what this migration makes true: no
--       database rule checks waiter_id's or an assignment user_id's house
--       membership (and none says a gateway does); floor_seatings holds no
--       (seating, check) memory and says nothing of where it goes;
--       floor_settings' comment is pinned whole (6 and 10 are the checker's
--       values, an interim; no record, ruling or settings write). No
--       stored comment on a floor table, column or function pins a line of
--       the plan, which is edited live.
--   T12 what deletes a house: one with floor rows and no visit deletes in one
--       statement; one with a visit cannot; a table with floor rows cannot be
--       deleted first (scripts/synth/teardown.py's order, owed by PR15).
--
-- CI does not run supabase/tests. The invariants above that a static check
-- can see are also claims in
-- .planning/decisions/claims.d/feat-a-floor-has-sections-seatings-visits-and-assignments.jsonl,
-- which CI does run.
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
  p text;
  st text;
  msg text;
begin
  foreach t in array array['floor_sections', 'floor_table_sections', 'floor_seatings',
                           'floor_visits', 'floor_table_assignments', 'floor_settings'] loop
    assert (select c.relrowsecurity from pg_class c where c.oid = ('public.' || t)::regclass),
      format('T1 FAIL %s has row level security off', t);
    -- One privilege per call: a list passes when any one of them is held.
    foreach p in array array['SELECT', 'INSERT', 'UPDATE', 'DELETE'] loop
      continue when t = 'floor_visits' and p = 'DELETE';  -- nobody deletes a visit (T5)
      assert has_table_privilege('service_role', 'public.' || t, p),
        format('T1 FAIL service_role lacks %s on %s', p, t);
    end loop;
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
  nm text;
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

  -- A name the checker's JS .trim() would empty is refused; btrim() alone
  -- would let tabs, newlines and U+00A0 through.
  foreach nm in array array['', ' ', E'\t', E'\n', E' \r\n\t ', E'\x0b\x0c', E' ',
                            E' ', E'　', E'﻿', E' '] loop
    r := pg_temp.fl_try(format(
      'insert into public.floor_sections (restaurant_id, name) values (%L, %L)', pg_temp.fl('house_a'), nm));
    assert r = '23514:floor_sections_name_not_blank',
      format('T4 FAIL a blank section name was accepted: %s (%s)', to_json(nm), r);
  end loop;
  r := pg_temp.fl_try(format(
    'insert into public.floor_sections (restaurant_id, name) values (%L, %L)', pg_temp.fl('house_a'), E'\tPatio\n'));
  assert r = 'ok', format('T4 FAIL a padded real name was refused: %s', r);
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
  p3 uuid;
  p4 uuid;
  c1 uuid;
  c2 uuid;
  c_p1 uuid;
  self_id uuid := 'f4000000-0000-4000-8000-0000000000d1';
  g_p uuid := 'f4000000-0000-4000-8000-0000000000d2';
  g_c uuid := 'f4000000-0000-4000-8000-0000000000d3';
  g_c2 uuid := 'f4000000-0000-4000-8000-0000000000d4';
  h uuid := pg_temp.fl('house_a');
  t uuid := pg_temp.fl('t_a1');
  ins text := 'insert into public.floor_table_assignments (restaurant_id, table_id, user_id, kind, covers_assignment_id, valid_from, valid_until) values (%L, %L, %L, %L, %L, %L, %L)';
begin
  insert into public.floor_table_assignments (restaurant_id, table_id, user_id, valid_from, assigned_by)
  values (h, t, pg_temp.fl('a1'), '2026-10-31 18:00+00', pg_temp.fl('a2')) returning id into p1;

  r := pg_temp.fl_try(format(ins, h, t, pg_temp.fl('a2'), 'primary', null, '2026-10-31 19:00+00', null));
  assert r = '23P01:floor_table_assignments_one_primary_at_a_time', format('T6 FAIL a second open primary was accepted on the table: %s', r);
  r := pg_temp.fl_try(format(ins, h, t, pg_temp.fl('a2'), 'primary', null, '2026-10-31 17:00+00', '2026-10-31 18:30+00'));
  assert r = '23P01:floor_table_assignments_one_primary_at_a_time', format('T6 FAIL a primary overlapping the start was accepted: %s', r);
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
  assert r = '23P01:floor_table_assignments_one_primary_at_a_time', format('T6 FAIL an UPDATE moved a primary over another: %s', r);

  -- Covers (pick 3): one cover at a time per assignment.
  insert into public.floor_table_assignments (restaurant_id, table_id, user_id, kind, covers_assignment_id, valid_from, valid_until)
  values (h, t, pg_temp.fl('a1'), 'cover', p2, '2026-10-31 20:30+00', '2026-10-31 20:45+00') returning id into c1;
  r := pg_temp.fl_try(format(ins, h, t, pg_temp.fl('gone'), 'cover', p2, '2026-10-31 20:40+00', '2026-10-31 20:50+00'));
  assert r = '23P01:floor_table_assignments_one_cover_at_a_time', format('T6 FAIL two covers of one assignment overlapped: %s', r);
  r := pg_temp.fl_try(format(ins, h, t, pg_temp.fl('gone'), 'cover', p2, '2026-10-31 20:45+00', '2026-10-31 21:00+00'));
  assert r = 'ok', format('T6 FAIL a second break after the first was refused: %s', r);
  r := pg_temp.fl_try(format(ins, h, t, pg_temp.fl('a2'), 'cover', c1, '2026-10-31 20:31+00', '2026-10-31 20:32+00'));
  assert r = '23514:floor_table_assignments_cover_covers_a_primary', format('T6 FAIL a cover of a cover was accepted: %s', r);
  r := pg_temp.fl_try(format(ins, h, t, pg_temp.fl('a2'), 'cover', null, '2026-10-31 22:00+00', null));
  assert r = '23514:floor_table_assignments_cover_names_what_it_covers', format('T6 FAIL a cover of nothing was accepted: %s', r);
  r := pg_temp.fl_try(format(ins, h, pg_temp.fl('t_a3'), pg_temp.fl('a2'), 'primary', p2, '2026-10-31 22:00+00', null));
  assert r = '23514:floor_table_assignments_cover_names_what_it_covers', format('T6 FAIL a primary that covers was accepted: %s', r);
  r := pg_temp.fl_try(format(ins, h, pg_temp.fl('t_a2'), pg_temp.fl('a1'), 'cover', p2, '2026-10-31 21:30+00', null));
  assert r = '23503:floor_table_assignments_cover_same_table', format('T6 FAIL a cover on another table was accepted: %s', r);
  r := pg_temp.fl_try(format(ins, h, pg_temp.fl('t_a3'), pg_temp.fl('a2'), 'primary', null, '2026-10-31 22:00+00', '2026-10-31 22:00+00'));
  assert r = '23514:floor_table_assignments_interval_forward', format('T6 FAIL an empty interval was accepted: %s', r);

  -- A cover sits inside the primary it covers. p1 is [18:00, 20:00) and has
  -- no cover yet; p2 is [20:00, open) with covers [20:30, 20:45), [20:45, 21:00).
  r := pg_temp.fl_try(format(ins, h, t, pg_temp.fl('a2'), 'cover', p1, '2026-10-31 19:30+00', null));
  assert r = '23514:floor_table_assignments_cover_inside_its_primary', format('T6 FAIL (a) an open cover outlived its closed primary: %s', r);
  r := pg_temp.fl_try(format(ins, h, t, pg_temp.fl('a2'), 'cover', p1, '2026-10-31 19:30+00', '2026-10-31 20:30+00'));
  assert r = '23514:floor_table_assignments_cover_inside_its_primary', format('T6 FAIL (a) a cover ran past its primary''s end: %s', r);
  r := pg_temp.fl_try(format(ins, h, t, pg_temp.fl('a2'), 'cover', p1, '2026-10-31 10:00+00', '2026-10-31 10:10+00'));
  assert r = '23514:floor_table_assignments_cover_inside_its_primary', format('T6 FAIL (c) a cover began before its primary: %s', r);
  r := pg_temp.fl_try(format(ins, h, t, pg_temp.fl('a2'), 'cover', p1, '2026-10-31 19:30+00', '2026-10-31 20:00+00'));
  assert r = 'ok', format('T6 FAIL a cover ending as its primary ends was refused: %s', r);
  select id into c_p1 from public.floor_table_assignments where covers_assignment_id = p1;
  r := pg_temp.fl_try(format(ins, h, t, pg_temp.fl('gone'), 'cover', p2, '2026-10-31 19:50+00', '2026-10-31 20:10+00'));
  assert r = '23514:floor_table_assignments_cover_inside_its_primary', format('T6 FAIL (b) a cover of the next primary began while the last one''s cover was live: %s', r);
  assert not exists (
    select 1 from public.floor_table_assignments x
      join public.floor_table_assignments y
        on y.table_id = x.table_id and y.id <> x.id and y.kind = 'cover'
     where x.table_id = t and x.kind = 'cover'
       and tstzrange(x.valid_from, x.valid_until, '[)') && tstzrange(y.valid_from, y.valid_until, '[)')),
    'T6 FAIL (b) two covers are live at once on one table';

  -- (d) Nothing covers itself: by CHECK on a write, and an existing primary
  -- cannot be turned into one.
  r := pg_temp.fl_try(format(
    'insert into public.floor_table_assignments (id, restaurant_id, table_id, user_id, kind, covers_assignment_id, valid_from, valid_until) values (%L, %L, %L, %L, %L, %L, %L, %L)',
    self_id, h, t, pg_temp.fl('a2'), 'cover', self_id, '2026-10-31 08:10+00', '2026-10-31 08:20+00'));
  assert r = '23514:floor_table_assignments_cover_not_itself', format('T6 FAIL (d) a cover of itself was written: %s', r);
  insert into public.floor_table_assignments (restaurant_id, table_id, user_id, valid_from, valid_until)
  values (h, t, pg_temp.fl('a1'), '2026-10-31 08:00+00', '2026-10-31 09:00+00') returning id into p3;
  r := pg_temp.fl_try(format(
    'update public.floor_table_assignments set kind = %L, covers_assignment_id = id where id = %L', 'cover', p3));
  -- Either rule refuses it (the immutability trigger fires first); the case
  -- asserts the refusal, so a mutation of one rule is caught behaviourally
  -- further on, not here by its error name.
  assert r in ('23514:floor_table_assignments_kind_and_target_fixed', '23514:floor_table_assignments_cover_not_itself'),
    format('T6 FAIL (d) a primary was turned into a cover of itself: %s', r);

  -- (e) A primary with a cover cannot become a cover, even one moved inside
  -- the next primary's time: its own cover would then cover a cover.
  r := pg_temp.fl_try(format(
    'update public.floor_table_assignments set kind = %L, covers_assignment_id = %L, valid_from = %L, valid_until = %L where id = %L',
    'cover', p2, '2026-10-31 21:10+00', '2026-10-31 21:20+00', p1));
  assert r = '23514:floor_table_assignments_kind_and_target_fixed', format('T6 FAIL (e) a covered primary became a cover: %s', r);
  -- A cover is not rewired to another primary, nor turned into a primary.
  r := pg_temp.fl_try(format(
    'update public.floor_table_assignments set covers_assignment_id = %L, valid_from = %L, valid_until = %L where id = %L',
    p3, '2026-10-31 08:10+00', '2026-10-31 08:20+00', c1));
  assert r = '23514:floor_table_assignments_kind_and_target_fixed', format('T6 FAIL a cover was rewired to another primary: %s', r);
  r := pg_temp.fl_try(format(
    'update public.floor_table_assignments set kind = %L, covers_assignment_id = null, valid_from = %L, valid_until = %L where id = %L',
    'primary', '2026-10-31 06:00+00', '2026-10-31 07:00+00', c1));
  assert r = '23514:floor_table_assignments_kind_and_target_fixed', format('T6 FAIL a cover became a primary: %s', r);
  assert (select kind = 'primary' and covers_assignment_id is null from public.floor_table_assignments where id = p1)
     and (select covers_assignment_id = p1 from public.floor_table_assignments where id = c_p1),
    'T6 FAIL (e) the refused flip changed a row';

  -- (f) A primary's time cannot move off its covers; ended in order (the
  -- cover first, then the primary) it can.
  r := pg_temp.fl_try(format(
    'update public.floor_table_assignments set valid_until = %L where id = %L', '2026-10-31 20:40+00', p2));
  assert r = '23514:floor_table_assignments_cover_inside_its_primary', format('T6 FAIL (f) a primary ended under its cover: %s', r);
  r := pg_temp.fl_try(format(
    'update public.floor_table_assignments set valid_from = %L where id = %L', '2026-10-31 20:35+00', p2));
  assert r = '23514:floor_table_assignments_cover_inside_its_primary', format('T6 FAIL (f) a primary''s start moved past its cover: %s', r);
  select id into c2 from public.floor_table_assignments
   where covers_assignment_id = p2 and valid_from = '2026-10-31 20:45+00';
  r := pg_temp.fl_try(format(
    'update public.floor_table_assignments set valid_until = %L where id = %L', '2026-10-31 20:50+00', c2));
  assert r = 'ok', format('T6 FAIL a cover could not be ended early: %s', r);
  r := pg_temp.fl_try(format(
    'update public.floor_table_assignments set valid_until = %L, ended_by = %L where id = %L', '2026-10-31 20:50+00', pg_temp.fl('a2'), p2));
  assert r = 'ok', format('T6 FAIL a primary could not end after its covers: %s', r);
  r := pg_temp.fl_try(format(
    'update public.floor_table_assignments set valid_until = null where id = %L', c2));
  assert r = '23514:floor_table_assignments_cover_inside_its_primary', format('T6 FAIL (a) a cover was reopened past its ended primary: %s', r);

  -- (f) with open ends: an open cover of an open primary is allowed, and
  -- ending the primary while the cover is open (a reassignment mid-break) is
  -- refused rather than leaving an orphan open cover.
  insert into public.floor_table_assignments (restaurant_id, table_id, user_id, valid_from)
  values (h, pg_temp.fl('t_a4'), pg_temp.fl('a1'), '2026-10-31 18:00+00') returning id into p4;
  r := pg_temp.fl_try(format(ins, h, pg_temp.fl('t_a4'), pg_temp.fl('a2'), 'cover', p4, '2026-10-31 19:00+00', null));
  assert r = 'ok', format('T6 FAIL an open cover of an open primary was refused: %s', r);
  r := pg_temp.fl_try(format(
    'update public.floor_table_assignments set valid_until = %L where id = %L', '2026-10-31 20:00+00', p4));
  assert r = '23514:floor_table_assignments_cover_inside_its_primary', format('T6 FAIL (f) a primary ended while its cover stayed open: %s', r);

  -- One statement cannot get round the cover rules by its row order or by
  -- reusing a key. The foreign keys are checked only at the end of the
  -- statement, so each case here would pass them. t_a3 holds no assignment.
  -- (g) A cover listed before its primary in one INSERT is refused when it
  -- sits inside it: a cover names a row already written (the NOT FOUND rule
  -- in floor_table_assignments_do_not_overlap). This case is that rule's own
  -- effect: without the rule the statement is accepted. The outside-it case
  -- below and (h)'s first case are refused even without the rule, by the
  -- primary's covers-inside check and by the covered cover's is-covered
  -- check; for those two the rule is defence in depth, and the error code
  -- they assert says only which rule refused first.
  r := pg_temp.fl_try(format(
    'insert into public.floor_table_assignments (id, restaurant_id, table_id, user_id, kind, covers_assignment_id, valid_from, valid_until) values (%L, %L, %L, %L, %L, %L, %L, %L), (%L, %L, %L, %L, %L, null, %L, %L)',
    g_c, h, pg_temp.fl('t_a3'), pg_temp.fl('a2'), 'cover', g_p, '2026-11-04 06:10+00', '2026-11-04 06:20+00',
    g_p, h, pg_temp.fl('t_a3'), pg_temp.fl('a1'), 'primary', '2026-11-04 06:00+00', '2026-11-04 07:00+00'));
  assert r = '23503:floor_table_assignments_cover_same_table', format('T6 FAIL (g) a cover listed before its primary, inside it, was written: %s', r);
  -- (g) The same order, the cover outside its primary.
  r := pg_temp.fl_try(format(
    'insert into public.floor_table_assignments (id, restaurant_id, table_id, user_id, kind, covers_assignment_id, valid_from, valid_until) values (%L, %L, %L, %L, %L, %L, %L, null), (%L, %L, %L, %L, %L, null, %L, %L)',
    g_c, h, pg_temp.fl('t_a3'), pg_temp.fl('a2'), 'cover', g_p, '2026-11-02 20:12+00',
    g_p, h, pg_temp.fl('t_a3'), pg_temp.fl('a1'), 'primary', '2026-11-02 06:00+00', '2026-11-02 07:00+00'));
  assert r = '23503:floor_table_assignments_cover_same_table', format('T6 FAIL (g) a cover listed before its primary was written: %s', r);
  -- (h) A cover of a cover listed before the cover it covers, and after it.
  r := pg_temp.fl_try(format(
    'insert into public.floor_table_assignments (id, restaurant_id, table_id, user_id, kind, covers_assignment_id, valid_from, valid_until) values (%L, %L, %L, %L, %L, %L, %L, %L), (%L, %L, %L, %L, %L, %L, %L, %L)',
    g_c, h, t, pg_temp.fl('a2'), 'cover', g_c2, '2026-10-31 08:10+00', '2026-10-31 08:20+00',
    g_c2, h, t, pg_temp.fl('a1'), 'cover', p3, '2026-10-31 08:05+00', '2026-10-31 08:30+00'));
  assert r = '23503:floor_table_assignments_cover_same_table', format('T6 FAIL (h) a cover of a cover listed first was written: %s', r);
  r := pg_temp.fl_try(format(
    'insert into public.floor_table_assignments (id, restaurant_id, table_id, user_id, kind, covers_assignment_id, valid_from, valid_until) values (%L, %L, %L, %L, %L, %L, %L, %L), (%L, %L, %L, %L, %L, %L, %L, %L)',
    g_c2, h, t, pg_temp.fl('a1'), 'cover', p3, '2026-10-31 08:05+00', '2026-10-31 08:30+00',
    g_c, h, t, pg_temp.fl('a2'), 'cover', g_c2, '2026-10-31 08:10+00', '2026-10-31 08:20+00'));
  assert r = '23514:floor_table_assignments_cover_covers_a_primary', format('T6 FAIL (h) a cover of a cover listed second was written: %s', r);
  -- (i) p1, covered over [19:30, 20:00), deleted and written again as
  -- [18:00, 19:00) in one statement.
  r := pg_temp.fl_try(format(
    'with d as (delete from public.floor_table_assignments where id = %L returning id) insert into public.floor_table_assignments (id, restaurant_id, table_id, user_id, valid_from, valid_until) select d.id, %L, %L, %L, %L, %L from d',
    p1, h, t, pg_temp.fl('a1'), '2026-10-31 18:00+00', '2026-10-31 19:00+00'));
  assert r = '23514:floor_table_assignments_cover_inside_its_primary', format('T6 FAIL (i) a covered primary was written again narrower than its cover: %s', r);
  -- (j) The same key written again as a cover of p2: its old cover would
  -- then cover a cover.
  r := pg_temp.fl_try(format(
    'with d as (delete from public.floor_table_assignments where id = %L returning id) insert into public.floor_table_assignments (id, restaurant_id, table_id, user_id, kind, covers_assignment_id, valid_from, valid_until) select d.id, %L, %L, %L, %L, %L, %L, %L from d',
    p1, h, t, pg_temp.fl('a1'), 'cover', p2, '2026-10-31 20:10+00', '2026-10-31 20:20+00'));
  assert r = '23514:floor_table_assignments_cover_covers_a_primary', format('T6 FAIL (j) a covered primary was written again as a cover: %s', r);
  -- (k) p1's id handed to c1 (a cover of p2) in one UPDATE: p1's cover would
  -- then cover c1.
  r := pg_temp.fl_try(format(
    'update public.floor_table_assignments set id = case when id = %L then %L::uuid else %L::uuid end where id in (%L, %L)',
    p1, g_p, p1, p1, c1));
  assert r = '23514:floor_table_assignments_id_fixed', format('T6 FAIL (k) an id was handed from one assignment to another: %s', r);
  -- A primary listed before its cover, the cover inside it, is a normal write.
  r := pg_temp.fl_try(format(
    'insert into public.floor_table_assignments (id, restaurant_id, table_id, user_id, kind, covers_assignment_id, valid_from, valid_until) values (%L, %L, %L, %L, %L, null, %L, %L), (%L, %L, %L, %L, %L, %L, %L, %L)',
    g_p, h, pg_temp.fl('t_a3'), pg_temp.fl('a1'), 'primary', '2026-11-03 06:00+00', '2026-11-03 07:00+00',
    g_c, h, pg_temp.fl('t_a3'), pg_temp.fl('a2'), 'cover', g_p, '2026-11-03 06:10+00', '2026-11-03 06:20+00'));
  assert r = 'ok', format('T6 FAIL a primary and its cover in one INSERT were refused: %s', r);
  -- Whatever was refused above, the end state of every table holds.
  assert not exists (
    select 1 from public.floor_table_assignments c
      join public.floor_table_assignments pr on pr.id = c.covers_assignment_id
     where pr.kind <> 'primary'
        or not (tstzrange(pr.valid_from, pr.valid_until, '[)') @> tstzrange(c.valid_from, c.valid_until, '[)'))),
    'T6 FAIL a cover covers a cover, or sits outside its primary';

  -- An assignment names its person: not written without one, and not nulled
  -- by a direct UPDATE (T10 proves an account deletion still nulls it).
  r := pg_temp.fl_try(format(ins, h, pg_temp.fl('t_a3'), null, 'primary', null, '2026-11-01 08:00+00', '2026-11-01 09:00+00'));
  assert r = '23502', format('T6 FAIL a primary held by nobody was written: %s', r);
  r := pg_temp.fl_try(format(ins, h, pg_temp.fl('t_a4'), null, 'cover', p4, '2026-10-31 18:10+00', '2026-10-31 18:20+00'));
  assert r = '23502', format('T6 FAIL a cover by nobody was written: %s', r);
  r := pg_temp.fl_try(format('update public.floor_table_assignments set user_id = null where id = %L', p3));
  assert r = '23502', format('T6 FAIL a direct UPDATE un-named an assignment: %s', r);
  r := pg_temp.fl_try(format('update public.floor_table_assignments set user_id = %L where id = %L', pg_temp.fl('a2'), p3));
  assert r = 'ok', format('T6 FAIL an assignment could not be handed to another person: %s', r);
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

  -- The short-seating confirm's answer (the plan's §1a feature list): on a left
  -- seating only, and only stayed | quick_leave. t_a4 has no open seating, so
  -- a refusal there is the CHECK's, not the one-open index's.
  r := pg_temp.fl_try(format(
    'insert into public.floor_seatings (restaurant_id, table_id, state, seated_at, left_at, leave_kind) values (%L, %L, %L, %L, %L, %L)',
    h, t, 'left', t0, t0 + interval '5 minutes', 'quick_leave'));
  assert r = 'ok', format('T7 FAIL a quick leave was refused: %s', r);
  r := pg_temp.fl_try(format(
    'insert into public.floor_seatings (restaurant_id, table_id, state, seated_at, left_at, leave_kind) values (%L, %L, %L, %L, %L, %L)',
    h, t, 'left', t0, t0 + interval '6 minutes', 'stayed'));
  assert r = 'ok', format('T7 FAIL a "they stayed" was refused: %s', r);
  r := pg_temp.fl_try(format(
    'insert into public.floor_seatings (restaurant_id, table_id, state, seated_at, left_at, leave_kind) values (%L, %L, %L, %L, %L, %L)',
    h, pg_temp.fl('t_a4'), 'left', t0, t0 + interval '6 minutes', 'walked_out'));
  assert r = '23514:floor_seatings_leave_kind_known', format('T7 FAIL an unknown leave kind was accepted: %s', r);
  r := pg_temp.fl_try(format(
    'insert into public.floor_seatings (restaurant_id, table_id, state, seated_at, leave_kind) values (%L, %L, %L, %L, %L)',
    h, pg_temp.fl('t_a4'), 'seated', t0, 'stayed'));
  assert r = '23514:floor_seatings_leave_kind_known', format('T7 FAIL a seated party carried a leave kind: %s', r);
  r := pg_temp.fl_try(format(
    'insert into public.floor_seatings (restaurant_id, table_id, state, seated_at, paid_at, leave_kind) values (%L, %L, %L, %L, %L, %L)',
    h, pg_temp.fl('t_a4'), 'paid', t0, t0 + interval '5 minutes', 'quick_leave'));
  assert r = '23514:floor_seatings_leave_kind_known', format('T7 FAIL a paid party carried a leave kind: %s', r);
end $$;

-- T8 settings: the interim 6 and 10 (the checker's values, the executor's call
-- under the founder's 2026-10-31T16:57:09Z delegation; its record is owed, see
-- the migration's OWED TO THE PLAN), one row per house, the checker's bounds.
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

-- T11 the stored comments state only what this migration makes true.
do $$
declare
  c text;
  n text;
begin
  -- No database rule checks house membership, and no comment says one does
  -- (no gateway code checks it yet: the migration's OWED TO THE PLAN, 3-4).
  select col_description(a.attrelid, a.attnum) into c from pg_attribute a
   where a.attrelid = 'public.floor_seatings'::regclass and a.attname = 'waiter_id';
  assert c like '%The foreign key proves only that the person exists, not that they belong to this house; no database rule checks membership, so the code that writes this column must.%'
     and c not like '%is checked by%',
    format('T11 FAIL floor_seatings.waiter_id misstates who checks house membership: %s', c);
  select col_description(a.attrelid, a.attnum) into c from pg_attribute a
   where a.attrelid = 'public.floor_table_assignments'::regclass and a.attname = 'user_id';
  assert c like '%The foreign key proves only that the person exists, not that they belong to this house; no database rule checks membership, so the code that writes this column must.%'
     and c not like '%is checked by%',
    format('T11 FAIL floor_table_assignments.user_id misstates who checks house membership: %s', c);

  -- floor_seatings holds no (seating, check) memory, and says nothing of
  -- where it goes (the plan's PR12a still reads "Migrations: none").
  c := obj_description('public.floor_seatings'::regclass, 'pg_class');
  assert c like '%This table does not hold the (seating, check) memory that ADR 0347 D7 condition 7 needs.%'
     and c not like '%PR12a%',
    format('T11 FAIL floor_seatings promises where PR12a''s memory lives: %s', c);

  -- floor_settings' comment, pinned whole: 6 and 10 are the checker's values,
  -- an interim, and the comment names who can write the table (T1 proves
  -- it). A sentence added (a record or ruling claimed, a settings write that
  -- this migration does not make) or one dropped fails this.
  c := obj_description('public.floor_settings'::regclass, 'pg_class');
  assert c = 'A house''s floor settings: warn and late minutes and setup_complete (checker 0009). The defaults, warn 6 and late 10, are the checker''s values (checker 0001_init.sql:30-31), kept as an interim. No client role (anon, authenticated) holds a privilege on this table; service_role reads and writes it. ADR 0345 (the floor is ported); ADR 0346 defines the score on warn_after_min. No row is seeded.',
    format('T11 FAIL floor_settings misstates its interim 6 and 10 (its comment is pinned whole): %s', c);

  -- No stored comment on a floor table, column or function pins a line of the
  -- plan (floor-checker.md:NNN), which is edited live.
  for n, c in
    select cl.relname, obj_description(cl.oid, 'pg_class')
      from pg_class cl
     where cl.relnamespace = 'public'::regnamespace and cl.relkind = 'r' and cl.relname like 'floor\_%'
    union all
    select cl.relname || '.' || a.attname, col_description(a.attrelid, a.attnum)
      from pg_attribute a join pg_class cl on cl.oid = a.attrelid
     where cl.relnamespace = 'public'::regnamespace and cl.relkind = 'r' and cl.relname like 'floor\_%'
       and a.attnum > 0 and not a.attisdropped
    union all
    select p.proname, obj_description(p.oid, 'pg_proc')
      from pg_proc p
     where p.pronamespace = 'public'::regnamespace and p.proname like 'floor\_%'
  loop
    assert c is null or c !~ 'floor-checker\.md:[0-9]',
      format('T11 FAIL the stored comment on %s pins a plan line: %s', n, c);
  end loop;
end $$;

-- T12 what deletes a house (the migration's header).
do $$
declare
  r text;
  hb uuid := pg_temp.fl('house_b');
begin
  -- House B has a seating, a section and, here, an assignment and a settings
  -- row, but no visit.
  insert into public.floor_table_assignments (restaurant_id, table_id, user_id, valid_from)
  values (hb, pg_temp.fl('t_b1'), pg_temp.fl('b1'), '2026-10-31 18:00+00');
  insert into public.floor_settings (restaurant_id) values (hb);

  -- Deleting a table that has floor rows first, as teardown.py's order does,
  -- is refused (owed by PR15).
  r := pg_temp.fl_try(format('delete from public.restaurant_tables where id = %L', pg_temp.fl('t_b1')));
  assert r like '23503:floor\_%\_table\_same\_house', format('T12 FAIL a table with floor rows was deleted: %s', r);

  -- In one statement, a house with floor rows and no visit deletes.
  r := pg_temp.fl_try(format('delete from public.restaurants where id = %L', hb));
  assert r = 'ok', format('T12 FAIL a house with floor rows and no visit could not be deleted: %s', r);
  assert not exists (select 1 from public.floor_seatings where restaurant_id = hb)
     and not exists (select 1 from public.floor_sections where restaurant_id = hb)
     and not exists (select 1 from public.floor_table_assignments where restaurant_id = hb)
     and not exists (select 1 from public.floor_settings where restaurant_id = hb),
    'T12 FAIL a deleted house left floor rows behind';

  -- A house with a visit cannot be hard-deleted.
  r := pg_temp.fl_try(format('delete from public.restaurants where id = %L', pg_temp.fl('house_a')));
  assert r like '23001:floor\_visits\_%', format('T12 FAIL a house with visits was hard-deleted: %s', r);
end $$;

rollback;
