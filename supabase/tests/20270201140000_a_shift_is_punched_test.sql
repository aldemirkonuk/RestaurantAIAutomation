-- PR5 of the Floor Checker port (ADR 0345 D1; plan floor-checker.md §2 PR5).
-- Migration a_shift_is_punched adds shift_punches. This file proves:
--
--   T1  RLS is on, anon/authenticated hold no privilege and are refused at the
--       table, and service_role may read, write and close but not DELETE or
--       TRUNCATE.
--   T2  an auth.users id that is not a public.users.user_id is refused as the
--       recorder of a clock-in, of a clock-out and as the correcting manager,
--       and no shift_punches foreign key reaches auth.users.
--   T3  one open punch per person per house, refused by the overlap rule and,
--       with that trigger off (a race it cannot see), by the partial unique
--       index alone; a closed one frees the next; the same login on two
--       houses' rosters may be open in both.
--   T4  same house and same person: another house's shift, another person's
--       shift, an open shift, a called-out shift, another person's punch to
--       resume or correct, and a person not on the house's roster are refused.
--   T5  a punch is kept: written open with its recorder and closed once;
--       an edit, a re-open, a TRUNCATE and a direct DELETE are refused, even
--       of a punch whose house row is gone (an orphan, made by deleting the
--       house with referential actions off, then undone); no time ahead of the
--       server; created_at and the clock-out's record time are the server's.
--   T6  a person's punches do not overlap; touching ones are allowed.
--   T7  On break / Back is an out-and-in pair: one Back per break, a Back only
--       for an On break, and an On break with no Back stays open and pairs
--       with nothing.
--   T8  a manager's correction adds a row and leaves the original unchanged;
--       one correction per punch (chains allowed); not of an open punch; a
--       manager's; the same break/Back shape; the corrected punch stops
--       standing for the overlap rule.
--   T9  a punch survives its person leaving the team, and a removal mid-shift
--       (release_leaving_shifts) leaves an open punch on the worked part,
--       open; deleting the shift keeps the punch without it.
--   T10 deleting an account keeps the punch with its recorder nulled.
--   T11 punching never re-prices a shift: labor_cost and recorded_break_min
--       are untouched by a Clock in, an On break, a Back and a Clock out.
--   T12 a house's deletion takes its punches, and only its own (a case the
--       trigger lets a DELETE through: from inside another trigger, once the
--       house row is gone).
--   T13 a write from inside another trigger, while the house stands: an
--       UPDATE may only null shift_id, clocked_in_by or clocked_out_by (the
--       shape of a deleted shift's or account's SET NULL; the trigger cannot
--       tell whether one was deleted), and a DELETE is refused.
--   T14 a DELETE from inside another trigger of punches whose house row is
--       gone passes, while the house's accounts, roster and shifts still
--       stand (an orphan, made by deleting the house with referential
--       actions off, then undone): the trigger tests the house row, not
--       those.
--   T15 a house with no account and no shift: a DELETE of its punch from
--       inside another trigger is refused while the house stands, and the
--       house deleted from inside another trigger (its cascade at depth 3)
--       takes the punch.
--
-- Self-asserting: every block raises on a failure (assert -> P0004, or the
-- error itself), so `psql -v ON_ERROR_STOP=1 -f` stops at the first one. Run
-- it on a database built from supabase/migrations. It must FAIL on a build
-- without that migration (T1: the table does not exist) and PASS with it. One
-- transaction, rolled back: it leaves nothing behind.

begin;

create temp table sp_fx (k text primary key, v uuid not null);
insert into sp_fx (k, v) values
  ('house_a',   'e1000000-0000-4000-8000-00000000000a'),
  ('house_b',   'e1000000-0000-4000-8000-00000000000b'),
  ('house_c',   'e1000000-0000-4000-8000-00000000000c'),
  ('u_a1',      'e2000000-0000-4000-8000-0000000000a1'),
  ('u_mgr',     'e2000000-0000-4000-8000-0000000000a2'),
  ('u_gone',    'e2000000-0000-4000-8000-0000000000a9'),
  ('u_b1',      'e2000000-0000-4000-8000-0000000000b1'),
  ('auth_only', 'e2000000-0000-4000-8000-0000000000ff'),
  -- roster rows (team_members.id)
  ('m_a1',      'e3000000-0000-4000-8000-0000000000a1'),
  ('m_a2',      'e3000000-0000-4000-8000-0000000000a2'),
  ('m_t5',      'e3000000-0000-4000-8000-0000000000a5'),
  ('m_t6',      'e3000000-0000-4000-8000-0000000000a6'),
  ('m_t7',      'e3000000-0000-4000-8000-0000000000a7'),
  ('m_t8',      'e3000000-0000-4000-8000-0000000000a8'),
  ('m_leaver',  'e3000000-0000-4000-8000-0000000000a9'),
  ('m_t10',     'e3000000-0000-4000-8000-0000000000aa'),
  ('m_t11',     'e3000000-0000-4000-8000-0000000000ab'),
  ('m_t13',     'e3000000-0000-4000-8000-0000000000ad'),
  ('m_b1',      'e3000000-0000-4000-8000-0000000000b1'),
  ('m_b_a1',    'e3000000-0000-4000-8000-0000000000b2'),
  ('m_c1',      'e3000000-0000-4000-8000-0000000000c1'),
  ('not_rostered', 'e3000000-0000-4000-8000-0000000000ee'),
  -- shifts
  ('s_a1',      'e4000000-0000-4000-8000-0000000000a1'),
  ('s_a2',      'e4000000-0000-4000-8000-0000000000a2'),
  ('s_open',    'e4000000-0000-4000-8000-0000000000a3'),
  ('s_callout', 'e4000000-0000-4000-8000-0000000000a4'),
  ('s_open_owned', 'e4000000-0000-4000-8000-0000000000a5'),
  ('s_leaver',  'e4000000-0000-4000-8000-0000000000a9'),
  ('s_t11',     'e4000000-0000-4000-8000-0000000000ab'),
  ('s_b1',      'e4000000-0000-4000-8000-0000000000b1');

create function pg_temp.sp(key text) returns uuid language sql stable
  as $$ select v from pg_temp.sp_fx where k = key $$;

-- Runs one statement; returns 'ok', or its SQLSTATE and constraint name.
-- A refused statement is rolled back with its subtransaction.
create function pg_temp.sp_try(q text) returns text language plpgsql as $$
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

-- A day well in the past, so every interval below is back-dated and no two
-- tests share a person's timeline.
create function pg_temp.t0() returns timestamptz language sql stable
  as $$ select date_trunc('hour', now()) - interval '10 days' $$;

insert into public.restaurants (id, name, slug) values
  (pg_temp.sp('house_a'), 'Punch PR5 house A', 'punch-pr5-test-house-a'),
  (pg_temp.sp('house_b'), 'Punch PR5 house B', 'punch-pr5-test-house-b');

insert into public.users (user_id, email, name, restaurant_id, role) values
  (pg_temp.sp('u_a1'),   'punch-pr5-a1@x.test',   'Punch A1',   pg_temp.sp('house_a'), 'staff'),
  (pg_temp.sp('u_mgr'),  'punch-pr5-mgr@x.test',  'Punch Mgr',  pg_temp.sp('house_a'), 'manager'),
  (pg_temp.sp('u_gone'), 'punch-pr5-gone@x.test', 'Punch Gone', pg_temp.sp('house_a'), 'staff'),
  (pg_temp.sp('u_b1'),   'punch-pr5-b1@x.test',   'Punch B1',   pg_temp.sp('house_b'), 'staff');

insert into auth.users (id, email) values (pg_temp.sp('auth_only'), 'punch-pr5-auth-only@x.test');

-- u_a1 is on both houses' rosters (two rows, one login).
insert into public.team_members (id, restaurant_id, user_id, display_name) values
  (pg_temp.sp('m_a1'),     pg_temp.sp('house_a'), pg_temp.sp('u_a1'), 'PR5 A1'),
  (pg_temp.sp('m_a2'),     pg_temp.sp('house_a'), null,               'PR5 A2'),
  (pg_temp.sp('m_t5'),     pg_temp.sp('house_a'), null,               'PR5 T5'),
  (pg_temp.sp('m_t6'),     pg_temp.sp('house_a'), null,               'PR5 T6'),
  (pg_temp.sp('m_t7'),     pg_temp.sp('house_a'), null,               'PR5 T7'),
  (pg_temp.sp('m_t8'),     pg_temp.sp('house_a'), null,               'PR5 T8'),
  (pg_temp.sp('m_leaver'), pg_temp.sp('house_a'), null,               'PR5 Leaver'),
  (pg_temp.sp('m_t10'),    pg_temp.sp('house_a'), null,               'PR5 T10'),
  (pg_temp.sp('m_t11'),    pg_temp.sp('house_a'), null,               'PR5 T11'),
  (pg_temp.sp('m_t13'),    pg_temp.sp('house_a'), null,               'PR5 T13'),
  (pg_temp.sp('m_b1'),     pg_temp.sp('house_b'), pg_temp.sp('u_b1'), 'PR5 B1'),
  (pg_temp.sp('m_b_a1'),   pg_temp.sp('house_b'), pg_temp.sp('u_a1'), 'PR5 A1 at B');

insert into public.shifts (id, restaurant_id, member_id, shift_date, start_time, end_time, state, shift_type, labor_cost) values
  (pg_temp.sp('s_a1'),   pg_temp.sp('house_a'), pg_temp.sp('m_a1'),  (pg_temp.t0())::date, '10:00', '18:00', 'scheduled', 'pm', 800.00),
  (pg_temp.sp('s_a2'),   pg_temp.sp('house_a'), pg_temp.sp('m_a2'),  (pg_temp.t0())::date, '10:00', '18:00', 'scheduled', 'pm', 800.00),
  (pg_temp.sp('s_open'), pg_temp.sp('house_a'), null,                (pg_temp.t0())::date, '10:00', '18:00', 'open',      'open', null),
  (pg_temp.sp('s_callout'), pg_temp.sp('house_a'), pg_temp.sp('m_a2'), (pg_temp.t0())::date, '10:00', '18:00', 'callout', 'pm', 800.00),
  -- Open while still naming a person: the gateway reads it as open too
  -- (apps/api-gateway/src/team/schedule.service.ts:1043).
  (pg_temp.sp('s_open_owned'), pg_temp.sp('house_a'), pg_temp.sp('m_a2'), (pg_temp.t0())::date, '18:00', '23:00', 'open', 'pm', null),
  (pg_temp.sp('s_t11'),  pg_temp.sp('house_a'), pg_temp.sp('m_t11'), (pg_temp.t0())::date, '10:00', '18:00', 'scheduled', 'pm', 640.00),
  (pg_temp.sp('s_b1'),   pg_temp.sp('house_b'), pg_temp.sp('m_b1'),  (pg_temp.t0())::date, '10:00', '18:00', 'scheduled', 'pm', 800.00);

-- T1 RLS on; no client privilege; each client role refused at the table;
-- service_role reads, writes and closes, and never deletes.
do $$
declare
  r text;
  st text;
  msg text;
begin
  assert (select c.relrowsecurity from pg_class c where c.oid = 'public.shift_punches'::regclass),
    'T1 FAIL shift_punches has row level security off';
  assert has_table_privilege('service_role', 'public.shift_punches', 'SELECT, INSERT, UPDATE'),
    'T1 FAIL service_role cannot read and write shift_punches';
  assert not has_table_privilege('service_role', 'public.shift_punches', 'DELETE')
     and not has_table_privilege('service_role', 'public.shift_punches', 'TRUNCATE'),
    'T1 FAIL service_role may DELETE or TRUNCATE shift_punches';
  foreach r in array array['anon', 'authenticated'] loop
    assert not has_table_privilege(r, 'public.shift_punches',
                                   'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER'),
      format('T1 FAIL %s holds a privilege on shift_punches', r);
    st := 'ok';
    msg := '';
    begin
      execute format('set local role %I', r);
      execute 'select 1 from public.shift_punches limit 1';
    exception when others then
      get stacked diagnostics st = returned_sqlstate, msg = message_text;
    end;
    reset role;
    assert st = '42501' and strpos(msg, 'shift_punches') > 0,
      format('T1 FAIL %s reading shift_punches was not refused for the table: %s %s', r, st, msg);
  end loop;
end $$;

-- T2 actor FKs go to public.users.
do $$
declare
  r text;
  h uuid := pg_temp.sp('house_a');
  m uuid := pg_temp.sp('m_a2');
  t timestamptz := pg_temp.t0() + interval '20 hours';
  p uuid;
begin
  assert not exists (
    select 1 from pg_constraint c
     where c.contype = 'f' and c.conrelid = 'public.shift_punches'::regclass
       and c.confrelid = 'auth.users'::regclass),
    'T2 FAIL a shift_punches foreign key points at auth.users';

  r := pg_temp.sp_try(format(
    'insert into public.shift_punches (restaurant_id, member_id, source, clocked_in_at, clocked_in_by) values (%L, %L, %L, %L, %L)',
    h, m, 'floor_me', t, pg_temp.sp('auth_only')));
  assert r = '23503:shift_punches_clocked_in_by_fkey', format('T2 FAIL clocked_in_by with an auth.users id was not refused by its public.users foreign key: %s', r);

  insert into public.shift_punches (restaurant_id, member_id, source, clocked_in_at, clocked_in_by)
  values (h, m, 'floor_me', t, pg_temp.sp('u_mgr')) returning id into p;
  r := pg_temp.sp_try(format(
    'update public.shift_punches set clocked_out_at = %L, clocked_out_by = %L, clocked_out_source = %L, clocked_out_reason = %L where id = %L',
    t + interval '1 hour', pg_temp.sp('auth_only'), 'floor_me', 'clock_out', p));
  assert r = '23503:shift_punches_clocked_out_by_fkey', format('T2 FAIL clocked_out_by with an auth.users id was not refused by its public.users foreign key: %s', r);
  update public.shift_punches
     set clocked_out_at = t + interval '1 hour', clocked_out_by = pg_temp.sp('u_mgr'),
         clocked_out_source = 'floor_me', clocked_out_reason = 'clock_out'
   where id = p;

  -- The correcting manager, as the recorder of either end.
  r := pg_temp.sp_try(format(
    'insert into public.shift_punches (restaurant_id, member_id, source, clocked_in_at, clocked_in_by, clocked_out_at, clocked_out_by, clocked_out_source, clocked_out_reason, corrects_punch_id) values (%L, %L, %L, %L, %L, %L, %L, %L, %L, %L)',
    h, m, 'manager', t, pg_temp.sp('auth_only'), t + interval '50 minutes', pg_temp.sp('u_mgr'), 'manager', 'clock_out', p));
  assert r = '23503:shift_punches_clocked_in_by_fkey', format('T2 FAIL a correction with an auth.users id as its manager (in) was not refused by the public.users foreign key: %s', r);
  r := pg_temp.sp_try(format(
    'insert into public.shift_punches (restaurant_id, member_id, source, clocked_in_at, clocked_in_by, clocked_out_at, clocked_out_by, clocked_out_source, clocked_out_reason, corrects_punch_id) values (%L, %L, %L, %L, %L, %L, %L, %L, %L, %L)',
    h, m, 'manager', t, pg_temp.sp('u_mgr'), t + interval '50 minutes', pg_temp.sp('auth_only'), 'manager', 'clock_out', p));
  assert r = '23503:shift_punches_clocked_out_by_fkey', format('T2 FAIL a correction with an auth.users id as its manager (out) was not refused by the public.users foreign key: %s', r);
end $$;

-- T3 one open punch per person per house.
do $$
declare
  r text;
  h uuid := pg_temp.sp('house_a');
  t timestamptz := pg_temp.t0() + interval '10 hours';
  p uuid;
begin
  r := pg_temp.sp_try(format(
    'insert into public.shift_punches (restaurant_id, member_id, shift_id, source, clocked_in_at, clocked_in_by) values (%L, %L, %L, %L, %L, %L)',
    h, pg_temp.sp('m_a1'), pg_temp.sp('s_a1'), 'floor_me', t, pg_temp.sp('u_a1')));
  assert r = 'ok', format('T3 FAIL a Clock in on the person''s own shift was refused: %s', r);
  select id into p from public.shift_punches where member_id = pg_temp.sp('m_a1') and clocked_out_at is null;
  -- Two open punches always overlap: the overlap rule refuses first.
  r := pg_temp.sp_try(format(
    'insert into public.shift_punches (restaurant_id, member_id, source, clocked_in_at, clocked_in_by) values (%L, %L, %L, %L, %L)',
    h, pg_temp.sp('m_a1'), 'my_shifts', t + interval '2 hours', pg_temp.sp('u_a1')));
  assert r = '23P01', format('T3 FAIL a second open punch was not refused by the overlap rule: %s', r);
  -- The index holds on its own, where the trigger cannot see a concurrent row.
  alter table public.shift_punches disable trigger shift_punches_no_overlap;
  r := pg_temp.sp_try(format(
    'insert into public.shift_punches (restaurant_id, member_id, source, clocked_in_at, clocked_in_by) values (%L, %L, %L, %L, %L)',
    h, pg_temp.sp('m_a1'), 'my_shifts', t + interval '2 hours', pg_temp.sp('u_a1')));
  alter table public.shift_punches enable trigger shift_punches_no_overlap;
  assert r = '23505:shift_punches_one_open_per_person', format('T3 FAIL a second open punch passed the index: %s', r);

  -- The same login on house B's roster may be open there at the same time.
  r := pg_temp.sp_try(format(
    'insert into public.shift_punches (restaurant_id, member_id, source, clocked_in_at, clocked_in_by) values (%L, %L, %L, %L, %L)',
    pg_temp.sp('house_b'), pg_temp.sp('m_b_a1'), 'my_shifts', t + interval '1 hour', pg_temp.sp('u_a1')));
  assert r = 'ok', format('T3 FAIL the same login could not be open in a second house: %s', r);

  update public.shift_punches
     set clocked_out_at = t + interval '8 hours', clocked_out_by = pg_temp.sp('u_a1'),
         clocked_out_source = 'floor_me', clocked_out_reason = 'clock_out'
   where id = p;
  r := pg_temp.sp_try(format(
    'insert into public.shift_punches (restaurant_id, member_id, source, clocked_in_at, clocked_in_by) values (%L, %L, %L, %L, %L)',
    h, pg_temp.sp('m_a1'), 'my_shifts', t + interval '9 hours', pg_temp.sp('u_a1')));
  assert r = 'ok', format('T3 FAIL a closed punch did not free the next: %s', r);
end $$;

-- T4 same house, same person, the person's own planned shift, on the roster.
do $$
declare
  r text;
  h uuid := pg_temp.sp('house_a');
  t timestamptz := pg_temp.t0() + interval '30 hours';
  p_other uuid;
  p_other2 uuid;
begin
  r := pg_temp.sp_try(format(
    'insert into public.shift_punches (restaurant_id, member_id, shift_id, source, clocked_in_at, clocked_in_by) values (%L, %L, %L, %L, %L, %L)',
    h, pg_temp.sp('m_a2'), pg_temp.sp('s_b1'), 'floor_me', t, pg_temp.sp('u_mgr')));
  assert r = '23503:shift_punches_shift_same_house', format('T4 FAIL house A punched against house B''s shift: %s', r);

  r := pg_temp.sp_try(format(
    'insert into public.shift_punches (restaurant_id, member_id, shift_id, source, clocked_in_at, clocked_in_by) values (%L, %L, %L, %L, %L, %L)',
    h, pg_temp.sp('m_a2'), pg_temp.sp('s_a1'), 'manager', t, pg_temp.sp('u_mgr')));
  assert r = '23514', format('T4 FAIL a punch took another person''s shift: %s', r);

  r := pg_temp.sp_try(format(
    'insert into public.shift_punches (restaurant_id, member_id, shift_id, source, clocked_in_at, clocked_in_by) values (%L, %L, %L, %L, %L, %L)',
    h, pg_temp.sp('m_a2'), pg_temp.sp('s_open'), 'manager', t, pg_temp.sp('u_mgr')));
  assert r = '23514', format('T4 FAIL a punch took an open shift: %s', r);
  r := pg_temp.sp_try(format(
    'insert into public.shift_punches (restaurant_id, member_id, shift_id, source, clocked_in_at, clocked_in_by) values (%L, %L, %L, %L, %L, %L)',
    h, pg_temp.sp('m_a2'), pg_temp.sp('s_open_owned'), 'manager', t, pg_temp.sp('u_mgr')));
  assert r = '23514', format('T4 FAIL a punch took an open shift that still names the person: %s', r);

  r := pg_temp.sp_try(format(
    'insert into public.shift_punches (restaurant_id, member_id, shift_id, source, clocked_in_at, clocked_in_by) values (%L, %L, %L, %L, %L, %L)',
    h, pg_temp.sp('m_a2'), pg_temp.sp('s_callout'), 'manager', t, pg_temp.sp('u_mgr')));
  assert r = '23514', format('T4 FAIL a punch took the person''s called-out shift: %s', r);

  r := pg_temp.sp_try(format(
    'insert into public.shift_punches (restaurant_id, member_id, source, clocked_in_at, clocked_in_by) values (%L, %L, %L, %L, %L)',
    h, pg_temp.sp('not_rostered'), 'manager', t, pg_temp.sp('u_mgr')));
  assert r = '23503', format('T4 FAIL a person not on the roster clocked in: %s', r);

  r := pg_temp.sp_try(format(
    'insert into public.shift_punches (restaurant_id, member_id, source, clocked_in_at, clocked_in_by) values (%L, %L, %L, %L, %L)',
    h, pg_temp.sp('m_b1'), 'manager', t, pg_temp.sp('u_mgr')));
  assert r = '23503', format('T4 FAIL house B''s person clocked in at house A: %s', r);

  -- Another person's On break cannot be resumed or corrected.
  insert into public.shift_punches (restaurant_id, member_id, source, clocked_in_at, clocked_in_by)
  values (h, pg_temp.sp('m_a2'), 'manager', t, pg_temp.sp('u_mgr')) returning id into p_other;
  update public.shift_punches
     set clocked_out_at = t + interval '2 hours', clocked_out_by = pg_temp.sp('u_mgr'),
         clocked_out_source = 'manager', clocked_out_reason = 'break'
   where id = p_other;
  r := pg_temp.sp_try(format(
    'insert into public.shift_punches (restaurant_id, member_id, source, clocked_in_at, clocked_in_by, resumes_punch_id) values (%L, %L, %L, %L, %L, %L)',
    h, pg_temp.sp('m_t6'), 'floor_me', t + interval '3 hours', pg_temp.sp('u_mgr'), p_other));
  assert r = '23503:shift_punches_resumes_same_person', format('T4 FAIL a Back resumed another person''s break: %s', r);
  r := pg_temp.sp_try(format(
    'insert into public.shift_punches (restaurant_id, member_id, source, clocked_in_at, clocked_in_by, clocked_out_at, clocked_out_by, clocked_out_source, clocked_out_reason, corrects_punch_id) values (%L, %L, %L, %L, %L, %L, %L, %L, %L, %L)',
    h, pg_temp.sp('m_t6'), 'manager', t - interval '5 days', pg_temp.sp('u_mgr'), t - interval '5 days' + interval '1 hour', pg_temp.sp('u_mgr'), 'manager', 'break', p_other));
  assert r = '23503:shift_punches_corrects_same_person', format('T4 FAIL a correction named another person''s punch: %s', r);

  -- Another person's Clock out, which no Back may resume and whose reason a
  -- correction would change: still the foreign key's to refuse, so the
  -- person's own rules never read someone else's punch.
  insert into public.shift_punches (restaurant_id, member_id, source, clocked_in_at, clocked_in_by)
  values (h, pg_temp.sp('m_a2'), 'manager', t + interval '2 hours 30 minutes', pg_temp.sp('u_mgr')) returning id into p_other2;
  update public.shift_punches
     set clocked_out_at = t + interval '2 hours 45 minutes', clocked_out_by = pg_temp.sp('u_mgr'),
         clocked_out_source = 'manager', clocked_out_reason = 'clock_out'
   where id = p_other2;
  r := pg_temp.sp_try(format(
    'insert into public.shift_punches (restaurant_id, member_id, source, clocked_in_at, clocked_in_by, resumes_punch_id) values (%L, %L, %L, %L, %L, %L)',
    h, pg_temp.sp('m_t6'), 'floor_me', t + interval '3 hours', pg_temp.sp('u_mgr'), p_other2));
  assert r = '23503:shift_punches_resumes_same_person', format('T4 FAIL a Back naming another person''s Clock out was not refused by the same-person foreign key: %s', r);
  r := pg_temp.sp_try(format(
    'insert into public.shift_punches (restaurant_id, member_id, source, clocked_in_at, clocked_in_by, clocked_out_at, clocked_out_by, clocked_out_source, clocked_out_reason, corrects_punch_id) values (%L, %L, %L, %L, %L, %L, %L, %L, %L, %L)',
    h, pg_temp.sp('m_t6'), 'manager', t - interval '5 days', pg_temp.sp('u_mgr'), t - interval '5 days' + interval '1 hour', pg_temp.sp('u_mgr'), 'manager', 'break', p_other2));
  assert r = '23503:shift_punches_corrects_same_person', format('T4 FAIL a correction naming another person''s Clock out was not refused by the same-person foreign key: %s', r);
end $$;

-- T5 a punch is kept.
do $$
declare
  r text;
  h uuid := pg_temp.sp('house_a');
  m uuid := pg_temp.sp('m_t5');
  t timestamptz := pg_temp.t0() + interval '10 hours';
  p uuid;
  row_before jsonb;
  pr public.shift_punches;
begin
  r := pg_temp.sp_try(format(
    'insert into public.shift_punches (restaurant_id, member_id, source, clocked_in_at) values (%L, %L, %L, %L)',
    h, m, 'floor_me', t));
  assert r = '23502', format('T5 FAIL a punch with no recorder was accepted: %s', r);

  -- A part of a clock-out with no time.
  r := pg_temp.sp_try(format(
    'insert into public.shift_punches (restaurant_id, member_id, source, clocked_in_at, clocked_in_by, clocked_out_by) values (%L, %L, %L, %L, %L, %L)',
    h, m, 'floor_me', t, pg_temp.sp('u_mgr'), pg_temp.sp('u_mgr')));
  assert r = '23514:shift_punches_out_is_whole', format('T5 FAIL a tap naming who clocked out, with no time, was accepted: %s', r);
  r := pg_temp.sp_try(format(
    'insert into public.shift_punches (restaurant_id, member_id, source, clocked_in_at, clocked_in_by, clocked_out_source) values (%L, %L, %L, %L, %L, %L)',
    h, m, 'floor_me', t, pg_temp.sp('u_mgr'), 'floor_me'));
  assert r = '23514:shift_punches_out_is_whole', format('T5 FAIL a tap with a clock-out source and no time was accepted: %s', r);
  r := pg_temp.sp_try(format(
    'insert into public.shift_punches (restaurant_id, member_id, source, clocked_in_at, clocked_in_by, clocked_out_reason) values (%L, %L, %L, %L, %L, %L)',
    h, m, 'floor_me', t, pg_temp.sp('u_mgr'), 'break'));
  assert r = '23514:shift_punches_out_is_whole', format('T5 FAIL a tap with a clock-out reason and no time was accepted: %s', r);
  r := pg_temp.sp_try(format(
    'insert into public.shift_punches (restaurant_id, member_id, source, clocked_in_at, clocked_in_by, clocked_out_recorded_at) values (%L, %L, %L, %L, %L, %L)',
    h, m, 'floor_me', t, pg_temp.sp('u_mgr'), t));
  assert r = '23514:shift_punches_out_is_whole', format('T5 FAIL a tap with a clock-out record time and no time was accepted: %s', r);

  r := pg_temp.sp_try(format(
    'insert into public.shift_punches (restaurant_id, member_id, source, clocked_in_at, clocked_in_by, clocked_out_at, clocked_out_by, clocked_out_source, clocked_out_reason) values (%L, %L, %L, %L, %L, %L, %L, %L, %L)',
    h, m, 'manager', t, pg_temp.sp('u_mgr'), t + interval '1 hour', pg_temp.sp('u_mgr'), 'manager', 'clock_out'));
  assert r = '23514', format('T5 FAIL a tap written closed was accepted: %s', r);

  r := pg_temp.sp_try(format(
    'insert into public.shift_punches (restaurant_id, member_id, source, clocked_in_at, clocked_in_by) values (%L, %L, %L, now() + interval ''5 minutes'', %L)',
    h, m, 'floor_me', pg_temp.sp('u_mgr')));
  assert r = '23514', format('T5 FAIL a clock-in in the future was accepted: %s', r);

  r := pg_temp.sp_try(format(
    'insert into public.shift_punches (restaurant_id, member_id, source, clocked_in_at, clocked_in_by) values (%L, %L, %L, %L, %L)',
    h, m, 'kiosk', t, pg_temp.sp('u_mgr')));
  assert r = '23514:shift_punches_source_known', format('T5 FAIL an unknown source was accepted: %s', r);

  insert into public.shift_punches (restaurant_id, member_id, source, clocked_in_at, clocked_in_by, created_at)
  values (h, m, 'floor_me', t, pg_temp.sp('u_mgr'), t) returning * into pr;
  p := pr.id;
  assert pr.created_at = now(), format('T5 FAIL created_at was taken from the writer: %s', pr.created_at);

  r := pg_temp.sp_try(format('update public.shift_punches set clocked_in_at = %L where id = %L', t - interval '1 hour', p));
  assert r = '23001', format('T5 FAIL a clock-in time was edited: %s', r);
  r := pg_temp.sp_try(format('update public.shift_punches set source = %L where id = %L', 'manager', p));
  assert r = '23001', format('T5 FAIL a punch''s source was edited: %s', r);
  r := pg_temp.sp_try(format('update public.shift_punches set clocked_in_by = null where id = %L', p));
  assert r = '23001', format('T5 FAIL who recorded the punch was erased: %s', r);
  r := pg_temp.sp_try(format(
    'update public.shift_punches set clocked_out_at = %L, clocked_out_by = %L, clocked_out_source = %L, clocked_out_reason = %L, source = %L where id = %L',
    t + interval '4 hours', pg_temp.sp('u_mgr'), 'floor_me', 'clock_out', 'manager', p));
  assert r = '23001', format('T5 FAIL a clock-out also edited the clock-in''s source: %s', r);
  r := pg_temp.sp_try(format(
    'update public.shift_punches set clocked_out_at = %L, clocked_out_source = %L, clocked_out_reason = %L where id = %L',
    t + interval '4 hours', 'floor_me', 'clock_out', p));
  assert r = '23001', format('T5 FAIL a clock-out naming nobody was accepted: %s', r);
  r := pg_temp.sp_try(format(
    'update public.shift_punches set clocked_out_by = %L, clocked_out_source = %L, clocked_out_reason = %L where id = %L',
    pg_temp.sp('u_mgr'), 'floor_me', 'clock_out', p));
  assert r = '23001', format('T5 FAIL a clock-out with no time was accepted: %s', r);
  r := pg_temp.sp_try(format(
    'update public.shift_punches set clocked_out_at = now() + interval ''5 minutes'', clocked_out_by = %L, clocked_out_source = %L, clocked_out_reason = %L where id = %L',
    pg_temp.sp('u_mgr'), 'floor_me', 'clock_out', p));
  assert r = '23514', format('T5 FAIL a clock-out in the future was accepted: %s', r);
  r := pg_temp.sp_try(format(
    'update public.shift_punches set clocked_out_at = %L, clocked_out_by = %L, clocked_out_source = %L, clocked_out_reason = %L where id = %L',
    t - interval '1 hour', pg_temp.sp('u_mgr'), 'floor_me', 'clock_out', p));
  assert r = '23514:shift_punches_out_after_in', format('T5 FAIL a clock-out before the clock-in was accepted: %s', r);
  r := pg_temp.sp_try(format(
    'update public.shift_punches set clocked_out_at = %L, clocked_out_by = %L, clocked_out_source = %L where id = %L',
    t + interval '4 hours', pg_temp.sp('u_mgr'), 'floor_me', p));
  assert r = '23514:shift_punches_out_is_whole', format('T5 FAIL a clock-out with no reason was accepted: %s', r);
  r := pg_temp.sp_try(format(
    'update public.shift_punches set clocked_out_at = %L, clocked_out_by = %L, clocked_out_reason = %L where id = %L',
    t + interval '4 hours', pg_temp.sp('u_mgr'), 'clock_out', p));
  assert r = '23514:shift_punches_out_is_whole', format('T5 FAIL a clock-out with no source was accepted: %s', r);
  r := pg_temp.sp_try(format(
    'update public.shift_punches set clocked_out_at = %L, clocked_out_by = %L, clocked_out_source = %L, clocked_out_reason = %L where id = %L',
    t + interval '4 hours', pg_temp.sp('u_mgr'), 'kiosk', 'clock_out', p));
  assert r = '23514:shift_punches_out_source_known', format('T5 FAIL an unknown clock-out source was accepted: %s', r);
  r := pg_temp.sp_try(format(
    'update public.shift_punches set clocked_out_at = %L, clocked_out_by = %L, clocked_out_source = %L, clocked_out_reason = %L where id = %L',
    t + interval '4 hours', pg_temp.sp('u_mgr'), 'floor_me', 'lunch', p));
  assert r = '23514:shift_punches_out_reason_known', format('T5 FAIL an unknown clock-out reason was accepted: %s', r);

  r := pg_temp.sp_try(format(
    'update public.shift_punches set clocked_out_at = %L, clocked_out_by = %L, clocked_out_source = %L, clocked_out_reason = %L, clocked_out_recorded_at = %L where id = %L',
    t + interval '4 hours', pg_temp.sp('u_mgr'), 'floor_me', 'clock_out', t, p));
  assert r = 'ok', format('T5 FAIL the clock-out was refused: %s', r);
  select * into pr from public.shift_punches where id = p;
  assert pr.clocked_out_recorded_at = now(), format('T5 FAIL the clock-out record time was taken from the writer: %s', pr.clocked_out_recorded_at);

  row_before := (select to_jsonb(x) from public.shift_punches x where id = p);
  r := pg_temp.sp_try(format(
    'update public.shift_punches set clocked_out_at = %L, clocked_out_by = %L where id = %L',
    t + interval '5 hours', pg_temp.sp('u_mgr'), p));
  assert r = '23001', format('T5 FAIL a punch was closed twice: %s', r);
  r := pg_temp.sp_try(format(
    'update public.shift_punches set clocked_out_at = null, clocked_out_by = null, clocked_out_source = null, clocked_out_reason = null, clocked_out_recorded_at = null where id = %L', p));
  assert r = '23001', format('T5 FAIL a closed punch was re-opened: %s', r);
  r := pg_temp.sp_try(format('delete from public.shift_punches where id = %L', p));
  assert r = '23001', format('T5 FAIL a punch was deleted: %s', r);
  r := pg_temp.sp_try('truncate public.shift_punches');
  assert r = '23001', format('T5 FAIL shift_punches was truncated: %s', r);
  assert (select to_jsonb(x) from public.shift_punches x where id = p) = row_before,
    'T5 FAIL a refused write changed the punch';
end $$;

-- T5 an orphan: house A's row deleted with referential actions off
-- (session_replication_role = replica), so its punches stay; a direct DELETE
-- of them is still refused. The block's own exception undoes it all.
do $$
declare
  r text;
  msg text;
  det text;
  h uuid := pg_temp.sp('house_a');
begin
  begin
    set local session_replication_role = replica;
    delete from public.restaurants where id = h;
    set local session_replication_role = origin;
    assert not exists (select 1 from public.restaurants where id = h), 'T5 FAIL house A was not removed for the orphan case';
    assert exists (select 1 from public.shift_punches where restaurant_id = h), 'T5 FAIL house A has no punch for the orphan case';
    r := pg_temp.sp_try(format('delete from public.shift_punches where restaurant_id = %L', h));
    raise exception 'T5 orphan undo' using detail = r;
  exception when raise_exception then
    get stacked diagnostics msg = message_text, det = pg_exception_detail;
    if msg is distinct from 'T5 orphan undo' then
      raise;
    end if;
    r := det;
  end;
  assert r = '23001', format('T5 FAIL a punch whose house row is gone was deleted directly: %s', r);
  assert exists (select 1 from public.restaurants where id = h), 'T5 FAIL the orphan case was not undone';
end $$;

-- T6 a person's punches do not overlap.
do $$
declare
  r text;
  h uuid := pg_temp.sp('house_a');
  m uuid := pg_temp.sp('m_t6');
  t timestamptz := pg_temp.t0() + interval '10 hours';
  p uuid;
begin
  insert into public.shift_punches (restaurant_id, member_id, source, clocked_in_at, clocked_in_by)
  values (h, m, 'manager', t, pg_temp.sp('u_mgr')) returning id into p;
  update public.shift_punches
     set clocked_out_at = t + interval '4 hours', clocked_out_by = pg_temp.sp('u_mgr'),
         clocked_out_source = 'manager', clocked_out_reason = 'clock_out'
   where id = p;

  r := pg_temp.sp_try(format(
    'insert into public.shift_punches (restaurant_id, member_id, source, clocked_in_at, clocked_in_by) values (%L, %L, %L, %L, %L)',
    h, m, 'manager', t + interval '2 hours', pg_temp.sp('u_mgr')));
  assert r = '23P01', format('T6 FAIL a back-dated clock-in inside a closed punch was accepted: %s', r);
  r := pg_temp.sp_try(format(
    'insert into public.shift_punches (restaurant_id, member_id, source, clocked_in_at, clocked_in_by) values (%L, %L, %L, %L, %L)',
    h, m, 'manager', t - interval '1 hour', pg_temp.sp('u_mgr')));
  assert r = '23P01', format('T6 FAIL an open punch starting before a closed one was accepted: %s', r);
  r := pg_temp.sp_try(format(
    'insert into public.shift_punches (restaurant_id, member_id, source, clocked_in_at, clocked_in_by) values (%L, %L, %L, %L, %L)',
    h, m, 'manager', t + interval '4 hours', pg_temp.sp('u_mgr')));
  assert r = 'ok', format('T6 FAIL a punch touching the last one was refused: %s', r);
end $$;

-- T7 On break / Back.
do $$
declare
  r text;
  h uuid := pg_temp.sp('house_a');
  m uuid := pg_temp.sp('m_t7');
  t timestamptz := pg_temp.t0() + interval '10 hours';
  p1 uuid;
  b1 uuid;
  cb1 uuid;
  p2 uuid;
  p3 uuid;
  p4 uuid;
begin
  -- Clock in, On break, Back, Clock out: a closed pair.
  insert into public.shift_punches (restaurant_id, member_id, source, clocked_in_at, clocked_in_by)
  values (h, m, 'floor_me', t, pg_temp.sp('u_mgr')) returning id into p1;
  update public.shift_punches
     set clocked_out_at = t + interval '3 hours', clocked_out_by = pg_temp.sp('u_mgr'),
         clocked_out_source = 'floor_me', clocked_out_reason = 'break'
   where id = p1;

  r := pg_temp.sp_try(format(
    'insert into public.shift_punches (restaurant_id, member_id, source, clocked_in_at, clocked_in_by, resumes_punch_id) values (%L, %L, %L, %L, %L, %L)',
    h, m, 'floor_me', t + interval '2 hours 50 minutes', pg_temp.sp('u_mgr'), p1));
  assert r = '23P01', format('T7 FAIL a Back before its On break was accepted: %s', r);

  insert into public.shift_punches (restaurant_id, member_id, source, clocked_in_at, clocked_in_by, resumes_punch_id)
  values (h, m, 'floor_me', t + interval '3 hours 30 minutes', pg_temp.sp('u_mgr'), p1) returning id into b1;
  update public.shift_punches
     set clocked_out_at = t + interval '8 hours', clocked_out_by = pg_temp.sp('u_mgr'),
         clocked_out_source = 'floor_me', clocked_out_reason = 'clock_out'
   where id = b1;
  assert (select b.clocked_in_at - a.clocked_out_at
            from public.shift_punches a join public.shift_punches b on b.resumes_punch_id = a.id
           where a.id = p1) = interval '30 minutes',
    'T7 FAIL the closed pair does not give the 30-minute break';

  -- A correction of the Back keeps it a Back.
  r := pg_temp.sp_try(format(
    'insert into public.shift_punches (restaurant_id, member_id, source, clocked_in_at, clocked_in_by, clocked_out_at, clocked_out_by, clocked_out_source, clocked_out_reason, corrects_punch_id) values (%L, %L, %L, %L, %L, %L, %L, %L, %L, %L)',
    h, m, 'manager', t + interval '3 hours 30 minutes', pg_temp.sp('u_mgr'), t + interval '7 hours', pg_temp.sp('u_mgr'), 'manager', 'clock_out', b1));
  assert r = '23514', format('T7 FAIL a correction unlinked a Back from its break: %s', r);
  r := pg_temp.sp_try(format(
    'insert into public.shift_punches (restaurant_id, member_id, source, clocked_in_at, clocked_in_by, resumes_punch_id, clocked_out_at, clocked_out_by, clocked_out_source, clocked_out_reason, corrects_punch_id) values (%L, %L, %L, %L, %L, %L, %L, %L, %L, %L, %L)',
    h, m, 'manager', t + interval '3 hours 30 minutes', pg_temp.sp('u_mgr'), p1, t + interval '7 hours', pg_temp.sp('u_mgr'), 'manager', 'clock_out', b1));
  assert r = 'ok', format('T7 FAIL a correction of a Back, still its break''s Back, was refused: %s', r);
  select id into cb1 from public.shift_punches where corrects_punch_id = b1;

  r := pg_temp.sp_try(format(
    'insert into public.shift_punches (restaurant_id, member_id, source, clocked_in_at, clocked_in_by, resumes_punch_id) values (%L, %L, %L, %L, %L, %L)',
    h, m, 'floor_me', t + interval '9 hours', pg_temp.sp('u_mgr'), p1));
  assert r = '23505:shift_punches_one_back_per_break', format('T7 FAIL a second Back for one break was accepted: %s', r);

  r := pg_temp.sp_try(format(
    'insert into public.shift_punches (restaurant_id, member_id, source, clocked_in_at, clocked_in_by, resumes_punch_id) values (%L, %L, %L, %L, %L, %L)',
    h, m, 'floor_me', t + interval '9 hours', pg_temp.sp('u_mgr'), cb1));
  assert r = '23514', format('T7 FAIL a Back resumed a Clock out: %s', r);

  -- An On break with no Back stays open and pairs with nothing: the next day's
  -- plain Clock in is accepted and names no punch.
  insert into public.shift_punches (restaurant_id, member_id, source, clocked_in_at, clocked_in_by)
  values (h, m, 'floor_me', t + interval '24 hours', pg_temp.sp('u_mgr')) returning id into p2;
  update public.shift_punches
     set clocked_out_at = t + interval '27 hours', clocked_out_by = pg_temp.sp('u_mgr'),
         clocked_out_source = 'floor_me', clocked_out_reason = 'break'
   where id = p2;
  insert into public.shift_punches (restaurant_id, member_id, source, clocked_in_at, clocked_in_by)
  values (h, m, 'my_shifts', t + interval '48 hours', pg_temp.sp('u_mgr')) returning id into p3;
  assert not exists (select 1 from public.shift_punches where resumes_punch_id = p2),
    'T7 FAIL the open break was paired';
  assert (select resumes_punch_id is null from public.shift_punches where id = p3),
    'T7 FAIL the next plain Clock in named a punch';
  assert (select clocked_out_reason = 'break' from public.shift_punches where id = p2),
    'T7 FAIL the open break lost its On break';

  -- A Back while already clocked in: the open punch blocks it.
  r := pg_temp.sp_try(format(
    'insert into public.shift_punches (restaurant_id, member_id, source, clocked_in_at, clocked_in_by, resumes_punch_id) values (%L, %L, %L, %L, %L, %L)',
    h, m, 'floor_me', t + interval '49 hours', pg_temp.sp('u_mgr'), p2));
  assert r in ('23505:shift_punches_one_open_per_person', '23P01'),
    format('T7 FAIL a Back over an open punch was accepted: %s', r);
  select id into p4 from public.shift_punches where resumes_punch_id = p2;
  assert p4 is null, 'T7 FAIL the late Back was written';
end $$;

-- T8 a manager's correction adds a row and leaves the original unchanged.
do $$
declare
  r text;
  h uuid := pg_temp.sp('house_a');
  m uuid := pg_temp.sp('m_t8');
  t timestamptz := pg_temp.t0() + interval '10 hours';
  p uuid;
  c1 uuid;
  c2 uuid;
  q uuid;
  original jsonb;
begin
  insert into public.shift_punches (restaurant_id, member_id, source, clocked_in_at, clocked_in_by)
  values (h, m, 'floor_me', t, pg_temp.sp('u_mgr')) returning id into p;

  r := pg_temp.sp_try(format(
    'insert into public.shift_punches (restaurant_id, member_id, source, clocked_in_at, clocked_in_by, clocked_out_at, clocked_out_by, clocked_out_source, clocked_out_reason, corrects_punch_id) values (%L, %L, %L, %L, %L, %L, %L, %L, %L, %L)',
    h, m, 'manager', t, pg_temp.sp('u_mgr'), t + interval '2 hours', pg_temp.sp('u_mgr'), 'manager', 'clock_out', p));
  assert r = '23514', format('T8 FAIL an open punch was corrected: %s', r);

  update public.shift_punches
     set clocked_out_at = t + interval '6 hours', clocked_out_by = pg_temp.sp('u_mgr'),
         clocked_out_source = 'floor_me', clocked_out_reason = 'clock_out'
   where id = p;
  original := (select to_jsonb(x) from public.shift_punches x where id = p);

  r := pg_temp.sp_try(format(
    'insert into public.shift_punches (restaurant_id, member_id, source, clocked_in_at, clocked_in_by, clocked_out_at, clocked_out_by, clocked_out_source, clocked_out_reason, corrects_punch_id) values (%L, %L, %L, %L, %L, %L, %L, %L, %L, %L)',
    h, m, 'floor_me', t, pg_temp.sp('u_mgr'), t + interval '4 hours', pg_temp.sp('u_mgr'), 'manager', 'clock_out', p));
  assert r = '23514:shift_punches_correction_is_a_managers', format('T8 FAIL a correction whose clock-in is not a manager''s was accepted: %s', r);
  r := pg_temp.sp_try(format(
    'insert into public.shift_punches (restaurant_id, member_id, source, clocked_in_at, clocked_in_by, clocked_out_at, clocked_out_by, clocked_out_source, clocked_out_reason, corrects_punch_id) values (%L, %L, %L, %L, %L, %L, %L, %L, %L, %L)',
    h, m, 'manager', t, pg_temp.sp('u_mgr'), t + interval '4 hours', pg_temp.sp('u_mgr'), 'manager', 'break', p));
  assert r = '23514', format('T8 FAIL a correction turned a Clock out into an On break: %s', r);
  r := pg_temp.sp_try(format(
    'insert into public.shift_punches (restaurant_id, member_id, source, clocked_in_at, clocked_in_by, corrects_punch_id) values (%L, %L, %L, %L, %L, %L)',
    h, m, 'manager', t, pg_temp.sp('u_mgr'), p));
  assert r = '23514', format('T8 FAIL a correction with no clock-out was accepted: %s', r);

  r := pg_temp.sp_try(format(
    'insert into public.shift_punches (restaurant_id, member_id, source, clocked_in_at, clocked_in_by, clocked_out_at, clocked_out_by, clocked_out_source, clocked_out_reason, corrects_punch_id) values (%L, %L, %L, %L, %L, %L, %L, %L, %L, %L)',
    h, m, 'manager', t, pg_temp.sp('u_mgr'), t - interval '1 hour', pg_temp.sp('u_mgr'), 'manager', 'clock_out', p));
  assert r = '23514:shift_punches_out_after_in', format('T8 FAIL a correction ending before it began was accepted: %s', r);
  r := pg_temp.sp_try(format(
    'insert into public.shift_punches (restaurant_id, member_id, source, clocked_in_at, clocked_in_by, clocked_out_at, clocked_out_by, clocked_out_source, clocked_out_reason, corrects_punch_id) values (%L, %L, %L, %L, %L, now() + interval ''5 minutes'', %L, %L, %L, %L)',
    h, m, 'manager', t, pg_temp.sp('u_mgr'), pg_temp.sp('u_mgr'), 'manager', 'clock_out', p));
  assert r = '23514', format('T8 FAIL a correction ending in the future was accepted: %s', r);
  r := pg_temp.sp_try(format(
    'insert into public.shift_punches (restaurant_id, member_id, source, clocked_in_at, clocked_in_by, clocked_out_at, clocked_out_source, clocked_out_reason, corrects_punch_id) values (%L, %L, %L, %L, %L, %L, %L, %L, %L)',
    h, m, 'manager', t, pg_temp.sp('u_mgr'), t + interval '4 hours', 'manager', 'clock_out', p));
  assert r = '23514', format('T8 FAIL a correction naming no manager for its clock-out was accepted: %s', r);
  r := pg_temp.sp_try(format(
    'insert into public.shift_punches (restaurant_id, member_id, source, clocked_in_at, clocked_in_by, clocked_out_at, clocked_out_by, clocked_out_source, clocked_out_reason, corrects_punch_id) values (%L, %L, %L, %L, %L, %L, %L, %L, %L, %L)',
    h, m, 'manager', t, pg_temp.sp('u_mgr'), t + interval '4 hours', pg_temp.sp('u_mgr'), 'floor_me', 'clock_out', p));
  assert r = '23514:shift_punches_correction_is_a_managers', format('T8 FAIL a correction whose clock-out is not a manager''s was accepted: %s', r);

  -- The correction: 10:00-14:00 for a punch of 10:00-16:00.
  r := pg_temp.sp_try(format(
    'insert into public.shift_punches (restaurant_id, member_id, source, clocked_in_at, clocked_in_by, clocked_out_at, clocked_out_by, clocked_out_source, clocked_out_reason, corrects_punch_id) values (%L, %L, %L, %L, %L, %L, %L, %L, %L, %L)',
    h, m, 'manager', t, pg_temp.sp('u_mgr'), t + interval '4 hours', pg_temp.sp('u_mgr'), 'manager', 'clock_out', p));
  assert r = 'ok', format('T8 FAIL the correction was refused: %s', r);
  select id into c1 from public.shift_punches where corrects_punch_id = p;
  assert (select to_jsonb(x) from public.shift_punches x where id = p) = original,
    'T8 FAIL the correction changed the original';
  assert (select count(*) from public.shift_punches where member_id = m) = 2,
    'T8 FAIL the correction did not add exactly one row';
  assert (select clocked_out_recorded_at = now() from public.shift_punches where id = c1),
    'T8 FAIL the correction''s record time is not the server''s';

  -- A second correction of the same punch, clear of the first in time, so
  -- only the one-correction rule can refuse it.
  r := pg_temp.sp_try(format(
    'insert into public.shift_punches (restaurant_id, member_id, source, clocked_in_at, clocked_in_by, clocked_out_at, clocked_out_by, clocked_out_source, clocked_out_reason, corrects_punch_id) values (%L, %L, %L, %L, %L, %L, %L, %L, %L, %L)',
    h, m, 'manager', t + interval '4 hours', pg_temp.sp('u_mgr'), t + interval '5 hours', pg_temp.sp('u_mgr'), 'manager', 'clock_out', p));
  assert r = '23505:shift_punches_one_correction_each', format('T8 FAIL a punch took a second correction: %s', r);

  -- A correction of the correction (the chain), 10:00-13:00.
  r := pg_temp.sp_try(format(
    'insert into public.shift_punches (restaurant_id, member_id, source, clocked_in_at, clocked_in_by, clocked_out_at, clocked_out_by, clocked_out_source, clocked_out_reason, corrects_punch_id) values (%L, %L, %L, %L, %L, %L, %L, %L, %L, %L)',
    h, m, 'manager', t, pg_temp.sp('u_mgr'), t + interval '3 hours', pg_temp.sp('u_mgr'), 'manager', 'clock_out', c1));
  assert r = 'ok', format('T8 FAIL the correction of the correction was refused: %s', r);
  select id into c2 from public.shift_punches where corrects_punch_id = c1;

  -- The corrected punches no longer stand: 13:30 is inside the original
  -- (10:00-16:00) and the first correction (10:00-14:00) but after the one
  -- that stands (10:00-13:00).
  r := pg_temp.sp_try(format(
    'insert into public.shift_punches (restaurant_id, member_id, source, clocked_in_at, clocked_in_by) values (%L, %L, %L, %L, %L)',
    h, m, 'manager', t + interval '3 hours 30 minutes', pg_temp.sp('u_mgr')));
  assert r = 'ok', format('T8 FAIL a corrected punch still blocked the time it gave up: %s', r);
  r := pg_temp.sp_try(format(
    'insert into public.shift_punches (restaurant_id, member_id, source, clocked_in_at, clocked_in_by, clocked_out_at, clocked_out_by, clocked_out_source, clocked_out_reason, corrects_punch_id) values (%L, %L, %L, %L, %L, %L, %L, %L, %L, %L)',
    h, m, 'manager', t, pg_temp.sp('u_mgr'), t + interval '4 hours', pg_temp.sp('u_mgr'), 'manager', 'clock_out', c2));
  assert r = '23P01', format('T8 FAIL a correction overlapping another standing punch was accepted: %s', r);
  -- A backwards correction while another punch stands (the open 13:30), so
  -- the overlap guard has a row to compare: still out_after_in's to refuse.
  r := pg_temp.sp_try(format(
    'insert into public.shift_punches (restaurant_id, member_id, source, clocked_in_at, clocked_in_by, clocked_out_at, clocked_out_by, clocked_out_source, clocked_out_reason, corrects_punch_id) values (%L, %L, %L, %L, %L, %L, %L, %L, %L, %L)',
    h, m, 'manager', t + interval '2 hours', pg_temp.sp('u_mgr'), t + interval '1 hour', pg_temp.sp('u_mgr'), 'manager', 'clock_out', c2));
  assert r = '23514:shift_punches_out_after_in', format('T8 FAIL a backwards correction beside a standing punch was not refused by shift_punches_out_after_in: %s', r);

  -- A Back resumes the newest correction of a break, not the corrected one.
  select id into q from public.shift_punches where member_id = m and clocked_out_at is null;
  update public.shift_punches
     set clocked_out_at = t + interval '5 hours', clocked_out_by = pg_temp.sp('u_mgr'),
         clocked_out_source = 'manager', clocked_out_reason = 'break'
   where id = q;
  r := pg_temp.sp_try(format(
    'insert into public.shift_punches (restaurant_id, member_id, source, clocked_in_at, clocked_in_by, clocked_out_at, clocked_out_by, clocked_out_source, clocked_out_reason, corrects_punch_id) values (%L, %L, %L, %L, %L, %L, %L, %L, %L, %L)',
    h, m, 'manager', t + interval '3 hours 30 minutes', pg_temp.sp('u_mgr'), t + interval '4 hours 30 minutes',
    pg_temp.sp('u_mgr'), 'manager', 'break', q));
  assert r = 'ok', format('T8 FAIL the correction of the break was refused: %s', r);
  r := pg_temp.sp_try(format(
    'insert into public.shift_punches (restaurant_id, member_id, source, clocked_in_at, clocked_in_by, resumes_punch_id) values (%L, %L, %L, %L, %L, %L)',
    h, m, 'manager', t + interval '6 hours', pg_temp.sp('u_mgr'), q));
  assert r = '23514', format('T8 FAIL a Back resumed a corrected break: %s', r);
end $$;

-- T9 a punch survives its person leaving, and a removal mid-shift.
do $$
declare
  r text;
  h uuid := pg_temp.sp('house_a');
  m uuid := pg_temp.sp('m_leaver');
  s uuid := pg_temp.sp('s_leaver');
  d date := (pg_temp.t0())::date;
  p uuid;
  res jsonb;
  rest_id uuid;
  sh public.shifts;
  pr public.shift_punches;
begin
  insert into public.shifts (id, restaurant_id, member_id, shift_date, start_time, end_time, state, shift_type, labor_cost)
  values (s, h, m, d, '12:00', '22:00', 'scheduled', 'pm', 1000.00);
  insert into public.shift_punches (restaurant_id, member_id, shift_id, source, clocked_in_at, clocked_in_by)
  values (h, m, s, 'floor_me', pg_temp.t0() + interval '2 hours', pg_temp.sp('u_mgr')) returning id into p;

  -- The removal at 16:00: the worked part keeps the row, the rest is a new
  -- open shift (20261201130000).
  res := public.release_leaving_shifts(h, m, '[]'::jsonb, jsonb_build_array(jsonb_build_object(
    'id', s,
    'was',    jsonb_build_object('shift_date', d, 'start_time', '12:00', 'end_time', '22:00'),
    'worked', jsonb_build_object('end_time', '16:00', 'recorded_break_min', null, 'labor_cost', 400.00),
    'rest',   jsonb_build_object('shift_date', d, 'start_time', '16:00', 'end_time', '22:00', 'recorded_break_min', null))));
  rest_id := (res #>> '{rests,0,rest_id}')::uuid;
  delete from public.team_members where id = m;

  select * into pr from public.shift_punches where id = p;
  assert found, 'T9 FAIL the punch went with its person';
  assert pr.shift_id = s and pr.clocked_out_at is null,
    format('T9 FAIL the open punch moved or was closed by the split: shift %s out %s', pr.shift_id, pr.clocked_out_at);
  select * into sh from public.shifts where id = s;
  assert sh.member_id = m and sh.end_time = '16:00',
    format('T9 FAIL the worked part is not the punched shift: member %s end %s', sh.member_id, sh.end_time);
  assert rest_id is not null and not exists (select 1 from public.shift_punches where shift_id = rest_id),
    'T9 FAIL the rest of the shift took a punch';

  r := pg_temp.sp_try(format(
    'insert into public.shift_punches (restaurant_id, member_id, source, clocked_in_at, clocked_in_by) values (%L, %L, %L, %L, %L)',
    h, m, 'manager', pg_temp.t0() + interval '30 hours', pg_temp.sp('u_mgr')));
  assert r = '23503', format('T9 FAIL a removed person clocked in again: %s', r);

  r := pg_temp.sp_try(format(
    'update public.shift_punches set clocked_out_at = %L, clocked_out_by = %L, clocked_out_source = %L, clocked_out_reason = %L where id = %L',
    pg_temp.t0() + interval '6 hours', pg_temp.sp('u_mgr'), 'manager', 'clock_out', p));
  assert r = 'ok', format('T9 FAIL a manager could not close a removed person''s punch: %s', r);
  r := pg_temp.sp_try(format(
    'insert into public.shift_punches (restaurant_id, member_id, shift_id, source, clocked_in_at, clocked_in_by, clocked_out_at, clocked_out_by, clocked_out_source, clocked_out_reason, corrects_punch_id) values (%L, %L, %L, %L, %L, %L, %L, %L, %L, %L, %L)',
    h, m, s, 'manager', pg_temp.t0() + interval '2 hours', pg_temp.sp('u_mgr'), pg_temp.t0() + interval '4 hours',
    pg_temp.sp('u_mgr'), 'manager', 'clock_out', p));
  assert r = 'ok', format('T9 FAIL a removed person''s punch could not be corrected: %s', r);

  -- Deleting the shift keeps both rows, without the shift.
  r := pg_temp.sp_try(format('delete from public.shifts where id = %L', s));
  assert r = 'ok', format('T9 FAIL a shift with punches could not be deleted: %s', r);
  assert (select count(*) from public.shift_punches where member_id = m and shift_id is null
             and clocked_in_at = pg_temp.t0() + interval '2 hours') = 2,
    'T9 FAIL deleting the shift lost a punch or kept its shift_id';
end $$;

-- T10 deleting an account keeps the punch with its recorder nulled.
do $$
declare
  r text;
  h uuid := pg_temp.sp('house_a');
  m uuid := pg_temp.sp('m_t10');
  g uuid := pg_temp.sp('u_gone');
  t timestamptz := pg_temp.t0() + interval '10 hours';
  p uuid;
begin
  insert into public.shift_punches (restaurant_id, member_id, source, clocked_in_at, clocked_in_by)
  values (h, m, 'floor_me', t, g) returning id into p;
  update public.shift_punches
     set clocked_out_at = t + interval '4 hours', clocked_out_by = g,
         clocked_out_source = 'floor_me', clocked_out_reason = 'clock_out'
   where id = p;
  r := pg_temp.sp_try(format('delete from public.users where user_id = %L', g));
  assert r = 'ok', format('T10 FAIL an account with punches could not be deleted: %s', r);
  assert (select clocked_in_by is null and clocked_out_by is null
                 and clocked_in_at = t and clocked_out_at = t + interval '4 hours'
            from public.shift_punches where id = p),
    'T10 FAIL the punch was not kept with its recorder nulled';
end $$;

-- T11 punching never re-prices a shift.
do $$
declare
  h uuid := pg_temp.sp('house_a');
  m uuid := pg_temp.sp('m_t11');
  s uuid := pg_temp.sp('s_t11');
  t timestamptz := pg_temp.t0() + interval '10 hours';
  before jsonb;
  p1 uuid;
  b1 uuid;
begin
  before := (select to_jsonb(x) from public.shifts x where id = s);
  insert into public.shift_punches (restaurant_id, member_id, shift_id, source, clocked_in_at, clocked_in_by)
  values (h, m, s, 'floor_me', t, pg_temp.sp('u_mgr')) returning id into p1;
  update public.shift_punches
     set clocked_out_at = t + interval '3 hours', clocked_out_by = pg_temp.sp('u_mgr'),
         clocked_out_source = 'floor_me', clocked_out_reason = 'break'
   where id = p1;
  insert into public.shift_punches (restaurant_id, member_id, shift_id, source, clocked_in_at, clocked_in_by, resumes_punch_id)
  values (h, m, s, 'floor_me', t + interval '3 hours 45 minutes', pg_temp.sp('u_mgr'), p1) returning id into b1;
  update public.shift_punches
     set clocked_out_at = t + interval '9 hours', clocked_out_by = pg_temp.sp('u_mgr'),
         clocked_out_source = 'floor_me', clocked_out_reason = 'clock_out'
   where id = b1;
  assert (select to_jsonb(x) from public.shifts x where id = s) = before,
    format('T11 FAIL a punch changed its shift: %s', (select to_jsonb(x) from public.shifts x where id = s));
end $$;

-- T12 a house's deletion takes its punches, and only its own.
do $$
declare
  r text;
  b uuid := pg_temp.sp('house_b');
  n_a bigint := (select count(*) from public.shift_punches where restaurant_id = pg_temp.sp('house_a'));
begin
  assert exists (select 1 from public.shift_punches where restaurant_id = b), 'T12 FAIL house B has no punch to take';
  r := pg_temp.sp_try(format('delete from public.restaurants where id = %L', b));
  assert r = 'ok', format('T12 FAIL a house with punches could not be deleted: %s', r);
  assert not exists (select 1 from public.shift_punches where restaurant_id = b), 'T12 FAIL the house''s punches outlived it';
  assert (select count(*) from public.shift_punches where restaurant_id = pg_temp.sp('house_a')) = n_a,
    'T12 FAIL another house''s punches went with it';
end $$;

-- T13 a write from inside another trigger, while the house stands.
create temp table sp_nested (q text not null);
create function pg_temp.sp_nested_run() returns trigger language plpgsql as $$
begin
  execute new.q;
  return new;
end $$;
create trigger sp_nested_run after insert on pg_temp.sp_nested
  for each row execute function pg_temp.sp_nested_run();

do $$
declare
  r text;
  h uuid := pg_temp.sp('house_a');
  m uuid := pg_temp.sp('m_t13');
  t timestamptz := pg_temp.t0() + interval '10 hours';
  p uuid;
  before jsonb;
  nest text := 'insert into pg_temp.sp_nested (q) values (%L)';
begin
  insert into public.shift_punches (restaurant_id, member_id, source, clocked_in_at, clocked_in_by)
  values (h, m, 'floor_me', t, pg_temp.sp('u_mgr')) returning id into p;
  update public.shift_punches
     set clocked_out_at = t + interval '4 hours', clocked_out_by = pg_temp.sp('u_mgr'),
         clocked_out_source = 'floor_me', clocked_out_reason = 'clock_out'
   where id = p;
  before := (select to_jsonb(x) from public.shift_punches x where id = p);

  r := pg_temp.sp_try(format(nest, format('update public.shift_punches set shift_id = %L where id = %L', pg_temp.sp('s_a1'), p)));
  assert r = '23001', format('T13 FAIL a nested write gave the punch a shift: %s', r);
  r := pg_temp.sp_try(format(nest, format('update public.shift_punches set clocked_in_by = %L where id = %L', pg_temp.sp('u_a1'), p)));
  assert r = '23001', format('T13 FAIL a nested write changed who recorded the clock-in: %s', r);
  r := pg_temp.sp_try(format(nest, format('update public.shift_punches set clocked_out_by = %L where id = %L', pg_temp.sp('u_a1'), p)));
  assert r = '23001', format('T13 FAIL a nested write changed who recorded the clock-out: %s', r);
  r := pg_temp.sp_try(format(nest, format('update public.shift_punches set clocked_in_at = %L where id = %L', t - interval '1 hour', p)));
  assert r = '23001', format('T13 FAIL a nested write moved the clock-in: %s', r);
  r := pg_temp.sp_try(format(nest, format('delete from public.shift_punches where id = %L', p)));
  assert r = '23001', format('T13 FAIL a nested DELETE removed a punch while its house stands: %s', r);
  assert (select to_jsonb(x) from public.shift_punches x where id = p) = before,
    'T13 FAIL a refused nested write changed the punch';

  -- The shape of a referential action's SET NULL is allowed from inside a
  -- trigger.
  r := pg_temp.sp_try(format(nest, format('update public.shift_punches set clocked_in_by = null where id = %L', p)));
  assert r = 'ok', format('T13 FAIL a nested null of the recorder was refused: %s', r);
end $$;

-- T14 an orphan's punches, deleted from inside another trigger: house A's row
-- deleted with referential actions off (session_replication_role = replica),
-- so its accounts, roster, shifts and punches stay. The block's own exception
-- undoes it all.
do $$
declare
  r text;
  msg text;
  h uuid := pg_temp.sp('house_a');
  n bigint := (select count(*) from public.shift_punches where restaurant_id = pg_temp.sp('house_a'));
  nest text := 'insert into pg_temp.sp_nested (q) values (%L)';
begin
  assert n > 0, 'T14 FAIL house A has no punch for the orphan case';
  begin
    set local session_replication_role = replica;
    delete from public.restaurants where id = h;
    set local session_replication_role = origin;
    assert not exists (select 1 from public.restaurants where id = h), 'T14 FAIL house A was not removed for the orphan case';
    assert exists (select 1 from public.users where restaurant_id = h)
       and exists (select 1 from public.team_members where restaurant_id = h)
       and exists (select 1 from public.shifts where restaurant_id = h),
      'T14 FAIL the orphan case lost house A''s accounts, roster or shifts';
    r := pg_temp.sp_try(format(nest, format('delete from public.shift_punches where restaurant_id = %L', h)));
    assert r = 'ok', format('T14 FAIL a nested DELETE of punches whose house row is gone was refused: %s', r);
    assert not exists (select 1 from public.shift_punches where restaurant_id = h), 'T14 FAIL the nested DELETE left a punch';
    raise exception 'T14 orphan undo';
  exception when raise_exception then
    get stacked diagnostics msg = message_text;
    if msg is distinct from 'T14 orphan undo' then
      raise;
    end if;
  end;
  assert exists (select 1 from public.restaurants where id = h), 'T14 FAIL the orphan case was not undone';
  assert (select count(*) from public.shift_punches where restaurant_id = h) = n,
    'T14 FAIL the orphan case did not put the punches back';
end $$;

-- T15 a house with no account and no shift; its one roster row's punch is
-- recorded by house A's manager.
insert into public.restaurants (id, name, slug) values
  (pg_temp.sp('house_c'), 'Punch PR5 house C', 'punch-pr5-test-house-c');
insert into public.team_members (id, restaurant_id, user_id, display_name) values
  (pg_temp.sp('m_c1'), pg_temp.sp('house_c'), null, 'PR5 C1');

do $$
declare
  r text;
  c uuid := pg_temp.sp('house_c');
  p uuid;
  nest text := 'insert into pg_temp.sp_nested (q) values (%L)';
begin
  insert into public.shift_punches (restaurant_id, member_id, source, clocked_in_at, clocked_in_by)
  values (c, pg_temp.sp('m_c1'), 'manager', pg_temp.t0() + interval '10 hours', pg_temp.sp('u_mgr')) returning id into p;
  assert not exists (select 1 from public.users where restaurant_id = c)
     and not exists (select 1 from public.shifts where restaurant_id = c),
    'T15 FAIL house C has an account or a shift';

  r := pg_temp.sp_try(format(nest, format('delete from public.shift_punches where id = %L', p)));
  assert r = '23001', format('T15 FAIL a nested DELETE removed a punch of a standing house with no account: %s', r);
  assert exists (select 1 from public.shift_punches where id = p), 'T15 FAIL a refused nested DELETE removed the punch';

  r := pg_temp.sp_try(format(nest, format('delete from public.restaurants where id = %L', c)));
  assert r = 'ok', format('T15 FAIL a house deleted from inside another trigger could not take its punch: %s', r);
  assert not exists (select 1 from public.restaurants where id = c), 'T15 FAIL house C still stands';
  assert not exists (select 1 from public.shift_punches where restaurant_id = c), 'T15 FAIL the house''s punch outlived it';
end $$;

rollback;
