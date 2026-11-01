-- PR5 of the Floor Checker port (ADR 0345; plan floor-checker.md §2 PR5).
-- Migration food_is_up adds meal_runs. This file proves:
--
--   T1  RLS is on, anon/authenticated hold no privilege and are refused at the
--       table; service_role may read and write but not DELETE or TRUNCATE; the
--       (id, restaurant_id) key PR9's ledger will reference is there.
--   T2  an auth.users id that is not a public.users.user_id is refused as who
--       raised, acknowledged or served a run, and no meal_runs foreign key
--       reaches auth.users.
--   T3  same house: a run cannot name another house's seating or a missing
--       one, and a seating with a run cannot be deleted from under it.
--   T4  a run is raised ready by a named person ("any staff"), not in the
--       future, for a party that has not left; created_at is the server's.
--   T5  the state machine: ready -> acknowledged -> served, one step at a
--       time, naming who and when; no skipping, no going back, no second
--       acknowledgement, nothing else edited on the way; Delivered from ready
--       is the two steps in one transaction.
--   T6  one ready run per course per seating.
--   T7  the course is known and the note is short, not blank, and clean.
--   T8  a run is kept: a direct DELETE and TRUNCATE are refused, and a direct
--       DELETE is refused even of a run whose house row is gone (an orphan,
--       made by deleting the house with referential actions off, then
--       undone).
--   T9  deleting an account keeps the run with its people nulled.
--   T10 with the state trigger off (a restore, a replica), the CHECKs alone
--       still refuse an incoherent row.
--   T11 a house's deletion takes its runs (a case the trigger lets a
--       DELETE through: from inside another trigger, once the house row is
--       gone).
--   T12 a write from inside another trigger, while the house stands: an
--       UPDATE may only null who raised, acknowledged or served (the shape of
--       a deleted account's SET NULL; the trigger cannot tell whether an
--       account was deleted), and a DELETE is refused.
--   T13 a DELETE from inside another trigger of runs whose house row is gone
--       passes, while the runs' seatings and the house's tables and accounts
--       still stand (an orphan, made by deleting the house with referential
--       actions off, then undone): the trigger tests the house row, not
--       those.
--   T14 a house with no account: a DELETE of its run from inside another
--       trigger is refused while the house stands, and the house deleted
--       from inside another trigger (its cascade at depth 3) takes the run.
--
-- Self-asserting: every block raises on a failure (assert -> P0004, or the
-- error itself), so `psql -v ON_ERROR_STOP=1 -f` stops at the first one. Run
-- it on a database built from supabase/migrations. It must FAIL on a build
-- without that migration (T1: the table does not exist) and PASS with it. One
-- transaction, rolled back: it leaves nothing behind.

begin;

create temp table mr_fx (k text primary key, v uuid not null);
insert into mr_fx (k, v) values
  ('house_a',   'f1000000-0000-4000-8000-00000000000a'),
  ('house_b',   'f1000000-0000-4000-8000-00000000000b'),
  ('house_c',   'f1000000-0000-4000-8000-00000000000c'),
  ('u_a1',      'f2000000-0000-4000-8000-0000000000a1'),
  ('u_mgr',     'f2000000-0000-4000-8000-0000000000a2'),
  ('u_gone',    'f2000000-0000-4000-8000-0000000000a9'),
  ('u_b1',      'f2000000-0000-4000-8000-0000000000b1'),
  ('auth_only', 'f2000000-0000-4000-8000-0000000000ff'),
  ('t_a1',      'f3000000-0000-4000-8000-0000000000a1'),
  ('t_a2',      'f3000000-0000-4000-8000-0000000000a2'),
  ('t_a3',      'f3000000-0000-4000-8000-0000000000a3'),
  ('t_a4',      'f3000000-0000-4000-8000-0000000000a4'),
  ('t_a5',      'f3000000-0000-4000-8000-0000000000a5'),
  ('t_a6',      'f3000000-0000-4000-8000-0000000000a6'),
  ('t_b1',      'f3000000-0000-4000-8000-0000000000b1'),
  ('t_b2',      'f3000000-0000-4000-8000-0000000000b2'),
  ('t_c1',      'f3000000-0000-4000-8000-0000000000c1'),
  ('seat_a1',   'f4000000-0000-4000-8000-0000000000a1'),
  ('seat_a2',   'f4000000-0000-4000-8000-0000000000a2'),
  ('seat_a3',   'f4000000-0000-4000-8000-0000000000a3'),
  ('seat_left', 'f4000000-0000-4000-8000-0000000000a4'),
  ('seat_paid', 'f4000000-0000-4000-8000-0000000000a5'),
  ('seat_del',  'f4000000-0000-4000-8000-0000000000a6'),
  ('seat_b1',   'f4000000-0000-4000-8000-0000000000b1'),
  ('seat_b_left', 'f4000000-0000-4000-8000-0000000000b2'),
  ('seat_c1',   'f4000000-0000-4000-8000-0000000000c1'),
  ('nowhere',   'f4000000-0000-4000-8000-0000000000ee');

create function pg_temp.mr(key text) returns uuid language sql stable
  as $$ select v from pg_temp.mr_fx where k = key $$;

-- Runs one statement; returns 'ok', or its SQLSTATE and constraint name.
-- A refused statement is rolled back with its subtransaction.
create function pg_temp.mr_try(q text) returns text language plpgsql as $$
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
  (pg_temp.mr('house_a'), 'Food PR5 house A', 'food-pr5-test-house-a'),
  (pg_temp.mr('house_b'), 'Food PR5 house B', 'food-pr5-test-house-b');

insert into public.users (user_id, email, name, restaurant_id, role) values
  (pg_temp.mr('u_a1'),   'food-pr5-a1@x.test',   'Food A1',   pg_temp.mr('house_a'), 'staff'),
  (pg_temp.mr('u_mgr'),  'food-pr5-mgr@x.test',  'Food Mgr',  pg_temp.mr('house_a'), 'manager'),
  (pg_temp.mr('u_gone'), 'food-pr5-gone@x.test', 'Food Gone', pg_temp.mr('house_a'), 'staff'),
  (pg_temp.mr('u_b1'),   'food-pr5-b1@x.test',   'Food B1',   pg_temp.mr('house_b'), 'staff');

insert into auth.users (id, email) values (pg_temp.mr('auth_only'), 'food-pr5-auth-only@x.test');

insert into public.restaurant_tables (id, restaurant_id, label, seats) values
  (pg_temp.mr('t_a1'), pg_temp.mr('house_a'), 'PR5-A1', 4),
  (pg_temp.mr('t_a2'), pg_temp.mr('house_a'), 'PR5-A2', 4),
  (pg_temp.mr('t_a3'), pg_temp.mr('house_a'), 'PR5-A3', 4),
  (pg_temp.mr('t_a4'), pg_temp.mr('house_a'), 'PR5-A4', 2),
  (pg_temp.mr('t_a5'), pg_temp.mr('house_a'), 'PR5-A5', 2),
  (pg_temp.mr('t_a6'), pg_temp.mr('house_a'), 'PR5-A6', 2),
  (pg_temp.mr('t_b1'), pg_temp.mr('house_b'), 'PR5-B1', 4),
  (pg_temp.mr('t_b2'), pg_temp.mr('house_b'), 'PR5-B2', 2);

insert into public.floor_seatings (id, restaurant_id, table_id, seated_by, seated_at) values
  (pg_temp.mr('seat_a1'),   pg_temp.mr('house_a'), pg_temp.mr('t_a1'), pg_temp.mr('u_a1'), now() - interval '1 hour'),
  (pg_temp.mr('seat_a2'),   pg_temp.mr('house_a'), pg_temp.mr('t_a2'), pg_temp.mr('u_a1'), now() - interval '1 hour'),
  (pg_temp.mr('seat_a3'),   pg_temp.mr('house_a'), pg_temp.mr('t_a3'), pg_temp.mr('u_a1'), now() - interval '1 hour'),
  (pg_temp.mr('seat_left'), pg_temp.mr('house_a'), pg_temp.mr('t_a4'), pg_temp.mr('u_a1'), now() - interval '2 hours'),
  (pg_temp.mr('seat_paid'), pg_temp.mr('house_a'), pg_temp.mr('t_a5'), pg_temp.mr('u_a1'), now() - interval '2 hours'),
  (pg_temp.mr('seat_del'),  pg_temp.mr('house_a'), pg_temp.mr('t_a6'), pg_temp.mr('u_a1'), now() - interval '1 hour'),
  (pg_temp.mr('seat_b1'),   pg_temp.mr('house_b'), pg_temp.mr('t_b1'), pg_temp.mr('u_b1'), now() - interval '1 hour'),
  (pg_temp.mr('seat_b_left'), pg_temp.mr('house_b'), pg_temp.mr('t_b2'), pg_temp.mr('u_b1'), now() - interval '2 hours');
update public.floor_seatings set state = 'left', left_at = now() - interval '30 minutes', left_by = pg_temp.mr('u_a1')
 where id = pg_temp.mr('seat_left');
update public.floor_seatings set state = 'left', left_at = now() - interval '30 minutes', left_by = pg_temp.mr('u_b1')
 where id = pg_temp.mr('seat_b_left');
update public.floor_seatings set state = 'paid', paid_at = now() - interval '10 minutes', paid_by = pg_temp.mr('u_a1')
 where id = pg_temp.mr('seat_paid');

-- T1 RLS on; no client privilege; each client role refused at the table;
-- service_role reads and writes and never deletes; PR9's key.
do $$
declare
  r text;
  st text;
  msg text;
begin
  assert (select c.relrowsecurity from pg_class c where c.oid = 'public.meal_runs'::regclass),
    'T1 FAIL meal_runs has row level security off';
  assert has_table_privilege('service_role', 'public.meal_runs', 'SELECT, INSERT, UPDATE'),
    'T1 FAIL service_role cannot read and write meal_runs';
  assert not has_table_privilege('service_role', 'public.meal_runs', 'DELETE')
     and not has_table_privilege('service_role', 'public.meal_runs', 'TRUNCATE'),
    'T1 FAIL service_role may DELETE or TRUNCATE meal_runs';
  foreach r in array array['anon', 'authenticated'] loop
    assert not has_table_privilege(r, 'public.meal_runs',
                                   'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER'),
      format('T1 FAIL %s holds a privilege on meal_runs', r);
    st := 'ok';
    msg := '';
    begin
      execute format('set local role %I', r);
      execute 'select 1 from public.meal_runs limit 1';
    exception when others then
      get stacked diagnostics st = returned_sqlstate, msg = message_text;
    end;
    reset role;
    assert st = '42501' and strpos(msg, 'meal_runs') > 0,
      format('T1 FAIL %s reading meal_runs was not refused for the table: %s %s', r, st, msg);
  end loop;
  -- PR9's floor_nudges_are_sent_once keys a nudge to (id, restaurant_id).
  -- Compared as attnum sets, with no unnest of conkey: a UNIQUE has no
  -- confkey to pair it with, and ADR 0076's shape guard
  -- (check_fk_repoint_by_referenced_column.py) refuses an unpaired unnest.
  assert exists (
    select 1 from pg_constraint c
     where c.conrelid = 'public.meal_runs'::regclass and c.contype = 'u'
       and cardinality(c.conkey) = 2
       and c.conkey::int[] @> array[
             (select a.attnum from pg_attribute a
               where a.attrelid = c.conrelid and a.attname = 'id'),
             (select a.attnum from pg_attribute a
               where a.attrelid = c.conrelid and a.attname = 'restaurant_id')]::int[]),
    'T1 FAIL meal_runs has no unique (id, restaurant_id) for a same-house reference';
end $$;

-- T2 actor FKs go to public.users.
do $$
declare
  r text;
  h uuid := pg_temp.mr('house_a');
  s uuid := pg_temp.mr('seat_a3');
  run uuid;
begin
  assert not exists (
    select 1 from pg_constraint c
     where c.contype = 'f' and c.conrelid = 'public.meal_runs'::regclass
       and c.confrelid = 'auth.users'::regclass),
    'T2 FAIL a meal_runs foreign key points at auth.users';

  r := pg_temp.mr_try(format(
    'insert into public.meal_runs (restaurant_id, seating_id, raised_by) values (%L, %L, %L)',
    h, s, pg_temp.mr('auth_only')));
  assert r = '23503:meal_runs_raised_by_fkey', format('T2 FAIL raised_by with an auth.users id was not refused by its public.users foreign key: %s', r);

  insert into public.meal_runs (restaurant_id, seating_id, course, raised_by, raised_at)
  values (h, s, 'drinks', pg_temp.mr('u_a1'), now() - interval '20 minutes') returning id into run;
  r := pg_temp.mr_try(format(
    'update public.meal_runs set state = %L, acknowledged_at = now(), acknowledged_by = %L where id = %L',
    'acknowledged', pg_temp.mr('auth_only'), run));
  assert r = '23503:meal_runs_acknowledged_by_fkey', format('T2 FAIL acknowledged_by with an auth.users id was not refused by its public.users foreign key: %s', r);
  update public.meal_runs set state = 'acknowledged', acknowledged_at = now() - interval '10 minutes',
         acknowledged_by = pg_temp.mr('u_a1')
   where id = run;
  r := pg_temp.mr_try(format(
    'update public.meal_runs set state = %L, served_at = now(), served_by = %L where id = %L',
    'served', pg_temp.mr('auth_only'), run));
  assert r = '23503:meal_runs_served_by_fkey', format('T2 FAIL served_by with an auth.users id was not refused by its public.users foreign key: %s', r);
end $$;

-- T3 same house.
do $$
declare
  r text;
begin
  r := pg_temp.mr_try(format(
    'insert into public.meal_runs (restaurant_id, seating_id, raised_by) values (%L, %L, %L)',
    pg_temp.mr('house_a'), pg_temp.mr('seat_b1'), pg_temp.mr('u_a1')));
  assert r = '23503:meal_runs_seating_same_house', format('T3 FAIL house A raised food for house B''s seating: %s', r);
  -- House B's party that has left: still the foreign key's to refuse, so the
  -- left rule never reads another house's seating.
  r := pg_temp.mr_try(format(
    'insert into public.meal_runs (restaurant_id, seating_id, raised_by) values (%L, %L, %L)',
    pg_temp.mr('house_a'), pg_temp.mr('seat_b_left'), pg_temp.mr('u_a1')));
  assert r = '23503:meal_runs_seating_same_house', format('T3 FAIL house A naming house B''s left seating was not refused by the same-house foreign key: %s', r);
  r := pg_temp.mr_try(format(
    'insert into public.meal_runs (restaurant_id, seating_id, raised_by) values (%L, %L, %L)',
    pg_temp.mr('house_a'), pg_temp.mr('nowhere'), pg_temp.mr('u_a1')));
  assert r = '23503:meal_runs_seating_same_house', format('T3 FAIL food was raised for no seating: %s', r);

  insert into public.meal_runs (restaurant_id, seating_id, raised_by)
  values (pg_temp.mr('house_a'), pg_temp.mr('seat_del'), pg_temp.mr('u_a1'));
  r := pg_temp.mr_try(format('delete from public.floor_seatings where id = %L', pg_temp.mr('seat_del')));
  assert r = '23503:meal_runs_seating_same_house', format('T3 FAIL a seating with a run was deleted: %s', r);
  assert exists (select 1 from public.meal_runs where seating_id = pg_temp.mr('seat_del')),
    'T3 FAIL the run went with the refused delete';
end $$;

-- T4 a run is raised ready, by a named person, now or earlier, for a party
-- still there.
do $$
declare
  r text;
  h uuid := pg_temp.mr('house_a');
  run public.meal_runs;
begin
  r := pg_temp.mr_try(format(
    'insert into public.meal_runs (restaurant_id, seating_id, state, raised_by, acknowledged_at, acknowledged_by) values (%L, %L, %L, %L, now(), %L)',
    h, pg_temp.mr('seat_a1'), 'acknowledged', pg_temp.mr('u_a1'), pg_temp.mr('u_mgr')));
  assert r = '23514', format('T4 FAIL a run was written already acknowledged: %s', r);
  -- A ready run carrying any part of an acknowledgement or a serve.
  r := pg_temp.mr_try(format(
    'insert into public.meal_runs (restaurant_id, seating_id, raised_by, acknowledged_at) values (%L, %L, %L, now())',
    h, pg_temp.mr('seat_a1'), pg_temp.mr('u_a1')));
  assert r = '23514:meal_runs_state_follows_timestamps', format('T4 FAIL a ready run was written with an acknowledgement time: %s', r);
  r := pg_temp.mr_try(format(
    'insert into public.meal_runs (restaurant_id, seating_id, raised_by, served_at) values (%L, %L, %L, now())',
    h, pg_temp.mr('seat_a1'), pg_temp.mr('u_a1')));
  assert r = '23514:meal_runs_state_follows_timestamps', format('T4 FAIL a ready run was written with a serve time: %s', r);
  r := pg_temp.mr_try(format(
    'insert into public.meal_runs (restaurant_id, seating_id, raised_by, acknowledged_by) values (%L, %L, %L, %L)',
    h, pg_temp.mr('seat_a1'), pg_temp.mr('u_a1'), pg_temp.mr('u_mgr')));
  assert r = '23514:meal_runs_actor_has_a_time', format('T4 FAIL a ready run was written naming who acknowledged it: %s', r);
  r := pg_temp.mr_try(format(
    'insert into public.meal_runs (restaurant_id, seating_id, raised_by, served_by) values (%L, %L, %L, %L)',
    h, pg_temp.mr('seat_a1'), pg_temp.mr('u_a1'), pg_temp.mr('u_mgr')));
  assert r = '23514:meal_runs_actor_has_a_time', format('T4 FAIL a ready run was written naming who served it: %s', r);
  r := pg_temp.mr_try(format(
    'insert into public.meal_runs (restaurant_id, seating_id) values (%L, %L)', h, pg_temp.mr('seat_a1')));
  assert r = '23502', format('T4 FAIL a run naming nobody was accepted: %s', r);
  r := pg_temp.mr_try(format(
    'insert into public.meal_runs (restaurant_id, seating_id, raised_by, raised_at) values (%L, %L, %L, now() + interval ''5 minutes'')',
    h, pg_temp.mr('seat_a1'), pg_temp.mr('u_a1')));
  assert r = '23514', format('T4 FAIL a run raised in the future was accepted: %s', r);
  r := pg_temp.mr_try(format(
    'insert into public.meal_runs (restaurant_id, seating_id, raised_by) values (%L, %L, %L)',
    h, pg_temp.mr('seat_left'), pg_temp.mr('u_a1')));
  assert r = '23514', format('T4 FAIL food was raised for a party that left: %s', r);

  -- A paid party is still at the table.
  r := pg_temp.mr_try(format(
    'insert into public.meal_runs (restaurant_id, seating_id, course, raised_by) values (%L, %L, %L, %L)',
    h, pg_temp.mr('seat_paid'), 'dessert', pg_temp.mr('u_a1')));
  assert r = 'ok', format('T4 FAIL food was refused for a paid party still seated: %s', r);

  insert into public.meal_runs (restaurant_id, seating_id, course, raised_by, raised_at, created_at)
  values (h, pg_temp.mr('seat_a1'), 'starters', pg_temp.mr('u_a1'), now() - interval '3 minutes', now() - interval '1 day')
  returning * into run;
  assert run.created_at = now(), format('T4 FAIL created_at was taken from the writer: %s', run.created_at);
  assert run.state = 'ready' and run.raised_by = pg_temp.mr('u_a1') and run.raised_at = now() - interval '3 minutes',
    'T4 FAIL the run did not record who raised it and when';
end $$;

-- T5 the state machine.
do $$
declare
  r text;
  h uuid := pg_temp.mr('house_a');
  id1 uuid;
  id2 uuid;
  run public.meal_runs;
  before jsonb;
begin
  insert into public.meal_runs (restaurant_id, seating_id, raised_by, raised_at, note)
  values (h, pg_temp.mr('seat_a1'), pg_temp.mr('u_a1'), now() - interval '10 minutes', 'two well done')
  returning id into id1;
  before := (select to_jsonb(x) from public.meal_runs x where id = id1);

  -- No skipping.
  r := pg_temp.mr_try(format(
    'update public.meal_runs set state = %L, served_at = now(), served_by = %L where id = %L',
    'served', pg_temp.mr('u_mgr'), id1));
  assert r = '23001', format('T5 FAIL ready went straight to served: %s', r);
  r := pg_temp.mr_try(format(
    'update public.meal_runs set state = %L, acknowledged_at = now(), acknowledged_by = %L, served_at = now(), served_by = %L where id = %L',
    'served', pg_temp.mr('u_mgr'), pg_temp.mr('u_mgr'), id1));
  assert r = '23001', format('T5 FAIL ready went to served in one write: %s', r);
  -- The acknowledgement names who, and when, and changes nothing else.
  r := pg_temp.mr_try(format(
    'update public.meal_runs set state = %L, acknowledged_at = now() where id = %L', 'acknowledged', id1));
  assert r = '23001', format('T5 FAIL an acknowledgement naming nobody was accepted: %s', r);
  r := pg_temp.mr_try(format(
    'update public.meal_runs set state = %L, acknowledged_by = %L where id = %L', 'acknowledged', pg_temp.mr('u_mgr'), id1));
  assert r = '23514:meal_runs_actor_has_a_time', format('T5 FAIL an acknowledgement with no time was accepted: %s', r);
  r := pg_temp.mr_try(format(
    'update public.meal_runs set acknowledged_at = now(), acknowledged_by = %L where id = %L', pg_temp.mr('u_mgr'), id1));
  assert r = '23001', format('T5 FAIL an acknowledgement that left the run ready was accepted: %s', r);
  r := pg_temp.mr_try(format(
    'update public.meal_runs set state = %L, acknowledged_at = now() - interval ''20 minutes'', acknowledged_by = %L where id = %L',
    'acknowledged', pg_temp.mr('u_mgr'), id1));
  assert r = '23514:meal_runs_timestamps_in_order', format('T5 FAIL an acknowledgement before the raise was accepted: %s', r);
  r := pg_temp.mr_try(format(
    'update public.meal_runs set state = %L, acknowledged_at = now() + interval ''5 minutes'', acknowledged_by = %L where id = %L',
    'acknowledged', pg_temp.mr('u_mgr'), id1));
  assert r = '23514', format('T5 FAIL an acknowledgement in the future was accepted: %s', r);
  r := pg_temp.mr_try(format(
    'update public.meal_runs set state = %L, acknowledged_at = now(), acknowledged_by = %L, note = %L where id = %L',
    'acknowledged', pg_temp.mr('u_mgr'), 'three well done', id1));
  assert r = '23001', format('T5 FAIL an acknowledgement edited the note: %s', r);
  r := pg_temp.mr_try(format('update public.meal_runs set note = %L where id = %L', 'three well done', id1));
  assert r = '23001', format('T5 FAIL a ready run''s note was edited: %s', r);
  r := pg_temp.mr_try(format('update public.meal_runs set raised_by = null where id = %L', id1));
  assert r = '23001', format('T5 FAIL who raised the run was erased: %s', r);
  assert (select to_jsonb(x) from public.meal_runs x where id = id1) = before,
    'T5 FAIL a refused write changed the run';

  update public.meal_runs
     set state = 'acknowledged', acknowledged_at = now() - interval '5 minutes', acknowledged_by = pg_temp.mr('u_mgr')
   where id = id1;
  select * into run from public.meal_runs where id = id1;
  assert run.state = 'acknowledged' and run.acknowledged_by = pg_temp.mr('u_mgr')
     and run.acknowledged_at = now() - interval '5 minutes'
     and run.raised_by = pg_temp.mr('u_a1') and run.raised_at = now() - interval '10 minutes',
    'T5 FAIL the acknowledgement did not record who and when, or moved the raise';

  -- No second acknowledgement; no going back.
  r := pg_temp.mr_try(format(
    'update public.meal_runs set acknowledged_at = now(), acknowledged_by = %L where id = %L', pg_temp.mr('u_a1'), id1));
  assert r = '23001', format('T5 FAIL a second acknowledgement replaced the first: %s', r);
  r := pg_temp.mr_try(format(
    'update public.meal_runs set state = %L, acknowledged_at = null, acknowledged_by = null where id = %L', 'ready', id1));
  assert r = '23001', format('T5 FAIL acknowledged went back to ready: %s', r);

  -- The serve names who, and when, after the acknowledgement.
  r := pg_temp.mr_try(format(
    'update public.meal_runs set served_at = now(), served_by = %L where id = %L', pg_temp.mr('u_a1'), id1));
  assert r = '23001', format('T5 FAIL a serve that left the run acknowledged was accepted: %s', r);
  r := pg_temp.mr_try(format('update public.meal_runs set state = %L, served_at = now() where id = %L', 'served', id1));
  assert r = '23001', format('T5 FAIL a serve naming nobody was accepted: %s', r);
  r := pg_temp.mr_try(format(
    'update public.meal_runs set state = %L, served_at = now() - interval ''7 minutes'', served_by = %L where id = %L',
    'served', pg_temp.mr('u_a1'), id1));
  assert r = '23514:meal_runs_timestamps_in_order', format('T5 FAIL a serve before the acknowledgement was accepted: %s', r);
  r := pg_temp.mr_try(format(
    'update public.meal_runs set state = %L, served_at = now() + interval ''5 minutes'', served_by = %L where id = %L',
    'served', pg_temp.mr('u_a1'), id1));
  assert r = '23514', format('T5 FAIL a serve in the future was accepted: %s', r);
  r := pg_temp.mr_try(format(
    'update public.meal_runs set state = %L, served_at = now(), served_by = %L, acknowledged_by = %L where id = %L',
    'served', pg_temp.mr('u_a1'), pg_temp.mr('u_a1'), id1));
  assert r = '23001', format('T5 FAIL a serve rewrote who acknowledged: %s', r);

  update public.meal_runs set state = 'served', served_at = now(), served_by = pg_temp.mr('u_a1') where id = id1;
  select * into run from public.meal_runs where id = id1;
  assert run.state = 'served' and run.served_by = pg_temp.mr('u_a1') and run.served_at = now()
     and run.acknowledged_by = pg_temp.mr('u_mgr') and run.acknowledged_at = now() - interval '5 minutes'
     and run.raised_by = pg_temp.mr('u_a1') and run.raised_at = now() - interval '10 minutes'
     and run.note = 'two well done',
    'T5 FAIL the served run does not carry who raised, acknowledged and served it, and when';

  r := pg_temp.mr_try(format(
    'update public.meal_runs set state = %L, served_at = null, served_by = null where id = %L', 'acknowledged', id1));
  assert r = '23001', format('T5 FAIL served went back to acknowledged: %s', r);
  r := pg_temp.mr_try(format(
    'update public.meal_runs set state = %L, acknowledged_at = null, acknowledged_by = null, served_at = null, served_by = null where id = %L',
    'ready', id1));
  assert r = '23001', format('T5 FAIL served went back to ready: %s', r);
  r := pg_temp.mr_try(format('update public.meal_runs set served_by = %L where id = %L', pg_temp.mr('u_mgr'), id1));
  assert r = '23001', format('T5 FAIL who served was rewritten: %s', r);

  -- Delivered from ready: both steps, in one transaction, by one person.
  insert into public.meal_runs (restaurant_id, seating_id, course, raised_by, raised_at)
  values (h, pg_temp.mr('seat_a1'), 'dessert', pg_temp.mr('u_a1'), now() - interval '2 minutes') returning id into id2;
  update public.meal_runs set state = 'acknowledged', acknowledged_at = now(), acknowledged_by = pg_temp.mr('u_mgr') where id = id2;
  update public.meal_runs set state = 'served', served_at = now(), served_by = pg_temp.mr('u_mgr') where id = id2;
  assert (select state = 'served' and acknowledged_at = served_at from public.meal_runs where id = id2),
    'T5 FAIL Delivered from ready did not land as both steps';
end $$;

-- T6 one ready run per course per seating.
do $$
declare
  r text;
  h uuid := pg_temp.mr('house_a');
  id1 uuid;
begin
  insert into public.meal_runs (restaurant_id, seating_id, course, raised_by)
  values (h, pg_temp.mr('seat_a2'), 'mains', pg_temp.mr('u_a1')) returning id into id1;
  r := pg_temp.mr_try(format(
    'insert into public.meal_runs (restaurant_id, seating_id, course, raised_by) values (%L, %L, %L, %L)',
    h, pg_temp.mr('seat_a2'), 'mains', pg_temp.mr('u_mgr')));
  assert r = '23505:meal_runs_one_ready_per_course', format('T6 FAIL a second ready run for the same course was accepted: %s', r);
  r := pg_temp.mr_try(format(
    'insert into public.meal_runs (restaurant_id, seating_id, course, raised_by) values (%L, %L, %L, %L)',
    h, pg_temp.mr('seat_a2'), 'starters', pg_temp.mr('u_mgr')));
  assert r = 'ok', format('T6 FAIL another course for the same seating was refused: %s', r);
  r := pg_temp.mr_try(format(
    'insert into public.meal_runs (restaurant_id, seating_id, course, raised_by) values (%L, %L, %L, %L)',
    h, pg_temp.mr('seat_a3'), 'mains', pg_temp.mr('u_mgr')));
  assert r = 'ok', format('T6 FAIL the same course for another seating was refused: %s', r);
  update public.meal_runs set state = 'acknowledged', acknowledged_at = now(), acknowledged_by = pg_temp.mr('u_a1') where id = id1;
  r := pg_temp.mr_try(format(
    'insert into public.meal_runs (restaurant_id, seating_id, course, raised_by) values (%L, %L, %L, %L)',
    h, pg_temp.mr('seat_a2'), 'mains', pg_temp.mr('u_mgr')));
  assert r = 'ok', format('T6 FAIL a new ready run after the first was acknowledged was refused: %s', r);
end $$;

-- T7 course and note.
do $$
declare
  r text;
  h uuid := pg_temp.mr('house_a');
  ins text := 'insert into public.meal_runs (restaurant_id, seating_id, course, note, raised_by) values (%L, %L, %L, %L, %L)';
begin
  r := pg_temp.mr_try(format(ins, h, pg_temp.mr('seat_a3'), 'soup', null, pg_temp.mr('u_a1')));
  assert r = '23514:meal_runs_course_known', format('T7 FAIL an unknown course was accepted: %s', r);
  r := pg_temp.mr_try(format(ins, h, pg_temp.mr('seat_a3'), 'other', repeat('x', 141), pg_temp.mr('u_a1')));
  assert r = '23514:meal_runs_note_clean', format('T7 FAIL a 141-character note was accepted: %s', r);
  r := pg_temp.mr_try(format(ins, h, pg_temp.mr('seat_a3'), 'other', '   ', pg_temp.mr('u_a1')));
  assert r = '23514:meal_runs_note_clean', format('T7 FAIL a blank note was accepted: %s', r);
  r := pg_temp.mr_try(format(ins, h, pg_temp.mr('seat_a3'), 'other', 'no' || chr(10) || 'onions', pg_temp.mr('u_a1')));
  assert r = '23514:meal_runs_note_clean', format('T7 FAIL a note with a control character was accepted: %s', r);
  r := pg_temp.mr_try(format(ins, h, pg_temp.mr('seat_a3'), 'other', repeat('x', 140), pg_temp.mr('u_a1')));
  assert r = 'ok', format('T7 FAIL a 140-character note was refused: %s', r);
end $$;

-- T8 a run is kept.
do $$
declare
  r text;
  n bigint := (select count(*) from public.meal_runs);
begin
  r := pg_temp.mr_try(format('delete from public.meal_runs where seating_id = %L', pg_temp.mr('seat_a1')));
  assert r = '23001', format('T8 FAIL a run was deleted: %s', r);
  r := pg_temp.mr_try('truncate public.meal_runs');
  assert r = '23001', format('T8 FAIL meal_runs was truncated: %s', r);
  assert (select count(*) from public.meal_runs) = n, 'T8 FAIL a refused write removed a run';
end $$;

-- T8 an orphan: house A's row deleted with referential actions off
-- (session_replication_role = replica), so its runs stay; a direct DELETE of
-- them is still refused. The block's own exception undoes it all.
do $$
declare
  r text;
  msg text;
  det text;
  h uuid := pg_temp.mr('house_a');
begin
  begin
    set local session_replication_role = replica;
    delete from public.restaurants where id = h;
    set local session_replication_role = origin;
    assert not exists (select 1 from public.restaurants where id = h), 'T8 FAIL house A was not removed for the orphan case';
    assert exists (select 1 from public.meal_runs where restaurant_id = h), 'T8 FAIL house A has no run for the orphan case';
    r := pg_temp.mr_try(format('delete from public.meal_runs where restaurant_id = %L', h));
    raise exception 'T8 orphan undo' using detail = r;
  exception when raise_exception then
    get stacked diagnostics msg = message_text, det = pg_exception_detail;
    if msg is distinct from 'T8 orphan undo' then
      raise;
    end if;
    r := det;
  end;
  assert r = '23001', format('T8 FAIL a run whose house row is gone was deleted directly: %s', r);
  assert exists (select 1 from public.restaurants where id = h), 'T8 FAIL the orphan case was not undone';
end $$;

-- T9 deleting an account keeps the run with its people nulled.
do $$
declare
  r text;
  g uuid := pg_temp.mr('u_gone');
  id1 uuid;
begin
  insert into public.meal_runs (restaurant_id, seating_id, course, raised_by, raised_at)
  values (pg_temp.mr('house_a'), pg_temp.mr('seat_a3'), 'drinks', g, now() - interval '9 minutes') returning id into id1;
  -- Raised, acknowledged and served by the one account, so all three go.
  update public.meal_runs set state = 'acknowledged', acknowledged_at = now() - interval '8 minutes', acknowledged_by = g where id = id1;
  update public.meal_runs set state = 'served', served_at = now() - interval '7 minutes', served_by = g where id = id1;
  r := pg_temp.mr_try(format('delete from public.users where user_id = %L', g));
  assert r = 'ok', format('T9 FAIL an account with runs could not be deleted: %s', r);
  assert (select raised_by is null and acknowledged_by is null and served_by is null
                 and raised_at = now() - interval '9 minutes'
                 and acknowledged_at = now() - interval '8 minutes'
                 and served_at = now() - interval '7 minutes' and state = 'served'
            from public.meal_runs where id = id1),
    'T9 FAIL the run was not kept with its people nulled';
end $$;

-- T10 the CHECKs hold without the trigger.
do $$
declare
  r text;
  h uuid := pg_temp.mr('house_a');
  s uuid := pg_temp.mr('seat_a3');
  ins text := 'insert into public.meal_runs (restaurant_id, seating_id, course, state, raised_by, raised_at, acknowledged_at, acknowledged_by) values (%L, %L, %L, %L, %L, %L, %L, %L)';
  ins2 text := 'insert into public.meal_runs (restaurant_id, seating_id, course, state, raised_by, raised_at, acknowledged_at, served_at) values (%L, %L, %L, %L, %L, %L, %L, %L)';
begin
  alter table public.meal_runs disable trigger meal_runs_states;
  r := pg_temp.mr_try(format(ins, h, s, 'dessert', 'acknowledged', pg_temp.mr('u_a1'), now(), null, null));
  assert r = '23514:meal_runs_state_follows_timestamps', format('T10 FAIL acknowledged with no time was accepted: %s', r);
  r := pg_temp.mr_try(format(ins, h, s, 'dessert', 'lost', pg_temp.mr('u_a1'), now(), null, null));
  assert r = '23514:meal_runs_state_follows_timestamps', format('T10 FAIL an unknown state was accepted: %s', r);
  r := pg_temp.mr_try(format(ins, h, s, 'dessert', 'ready', pg_temp.mr('u_a1'), now(), null, pg_temp.mr('u_mgr')));
  assert r = '23514:meal_runs_actor_has_a_time', format('T10 FAIL who acknowledged with no time was accepted: %s', r);
  r := pg_temp.mr_try(format(ins, h, s, 'dessert', 'acknowledged', pg_temp.mr('u_a1'), now(), now() - interval '1 minute', pg_temp.mr('u_mgr')));
  assert r = '23514:meal_runs_timestamps_in_order', format('T10 FAIL an acknowledgement before the raise was accepted: %s', r);
  r := pg_temp.mr_try(format(ins2, h, s, 'dessert', 'acknowledged', pg_temp.mr('u_a1'), now() - interval '3 minutes', now() - interval '2 minutes', now() - interval '1 minute'));
  assert r = '23514:meal_runs_state_follows_timestamps', format('T10 FAIL acknowledged with a serve time was accepted: %s', r);
  r := pg_temp.mr_try(format(ins2, h, s, 'dessert', 'served', pg_temp.mr('u_a1'), now() - interval '3 minutes', null, now() - interval '1 minute'));
  assert r = '23514:meal_runs_state_follows_timestamps', format('T10 FAIL served with no acknowledgement time was accepted: %s', r);
  r := pg_temp.mr_try(format(ins2, h, s, 'dessert', 'served', pg_temp.mr('u_a1'), now() - interval '3 minutes', now() - interval '2 minutes', null));
  assert r = '23514:meal_runs_state_follows_timestamps', format('T10 FAIL served with no serve time was accepted: %s', r);
  alter table public.meal_runs enable trigger meal_runs_states;
end $$;

-- T11 a house's deletion takes its runs.
do $$
declare
  r text;
  b uuid := pg_temp.mr('house_b');
begin
  insert into public.meal_runs (restaurant_id, seating_id, raised_by) values (b, pg_temp.mr('seat_b1'), pg_temp.mr('u_b1'));
  r := pg_temp.mr_try(format('delete from public.restaurants where id = %L', b));
  assert r = 'ok', format('T11 FAIL a house with runs could not be deleted: %s', r);
  assert not exists (select 1 from public.meal_runs where restaurant_id = b), 'T11 FAIL the house''s runs outlived it';
  assert exists (select 1 from public.meal_runs where restaurant_id = pg_temp.mr('house_a')),
    'T11 FAIL another house''s runs went with it';
end $$;

-- T12 a write from inside another trigger, while the house stands.
create temp table mr_nested (q text not null);
create function pg_temp.mr_nested_run() returns trigger language plpgsql as $$
begin
  execute new.q;
  return new;
end $$;
create trigger mr_nested_run after insert on pg_temp.mr_nested
  for each row execute function pg_temp.mr_nested_run();

do $$
declare
  r text;
  h uuid := pg_temp.mr('house_a');
  id1 uuid;
  before jsonb;
  nest text := 'insert into pg_temp.mr_nested (q) values (%L)';
begin
  insert into public.meal_runs (restaurant_id, seating_id, course, raised_by, raised_at, note)
  values (h, pg_temp.mr('seat_a2'), 'other', pg_temp.mr('u_a1'), now() - interval '9 minutes', 'table four')
  returning id into id1;
  update public.meal_runs set state = 'acknowledged', acknowledged_at = now() - interval '8 minutes', acknowledged_by = pg_temp.mr('u_a1') where id = id1;
  update public.meal_runs set state = 'served', served_at = now() - interval '7 minutes', served_by = pg_temp.mr('u_a1') where id = id1;
  before := (select to_jsonb(x) from public.meal_runs x where id = id1);

  r := pg_temp.mr_try(format(nest, format('update public.meal_runs set raised_by = %L where id = %L', pg_temp.mr('u_mgr'), id1)));
  assert r = '23001', format('T12 FAIL a nested write changed who raised the run: %s', r);
  r := pg_temp.mr_try(format(nest, format('update public.meal_runs set acknowledged_by = %L where id = %L', pg_temp.mr('u_mgr'), id1)));
  assert r = '23001', format('T12 FAIL a nested write changed who acknowledged the run: %s', r);
  r := pg_temp.mr_try(format(nest, format('update public.meal_runs set served_by = %L where id = %L', pg_temp.mr('u_mgr'), id1)));
  assert r = '23001', format('T12 FAIL a nested write changed who served the run: %s', r);
  r := pg_temp.mr_try(format(nest, format('update public.meal_runs set note = %L where id = %L', 'table five', id1)));
  assert r = '23001', format('T12 FAIL a nested write edited the note: %s', r);
  r := pg_temp.mr_try(format(nest, format('delete from public.meal_runs where id = %L', id1)));
  assert r = '23001', format('T12 FAIL a nested DELETE removed a run while its house stands: %s', r);
  assert (select to_jsonb(x) from public.meal_runs x where id = id1) = before,
    'T12 FAIL a refused nested write changed the run';

  r := pg_temp.mr_try(format(nest, format('update public.meal_runs set served_by = null where id = %L', id1)));
  assert r = 'ok', format('T12 FAIL a nested null of who served was refused: %s', r);
end $$;

-- T13 an orphan's runs, deleted from inside another trigger: house A's row
-- deleted with referential actions off (session_replication_role = replica),
-- so its seatings, tables, accounts and runs stay. The block's own exception
-- undoes it all.
do $$
declare
  r text;
  msg text;
  h uuid := pg_temp.mr('house_a');
  n bigint := (select count(*) from public.meal_runs where restaurant_id = pg_temp.mr('house_a'));
  nest text := 'insert into pg_temp.mr_nested (q) values (%L)';
begin
  assert n > 0, 'T13 FAIL house A has no run for the orphan case';
  begin
    set local session_replication_role = replica;
    delete from public.restaurants where id = h;
    set local session_replication_role = origin;
    assert not exists (select 1 from public.restaurants where id = h), 'T13 FAIL house A was not removed for the orphan case';
    assert not exists (select 1 from public.meal_runs m where m.restaurant_id = h
                        and not exists (select 1 from public.floor_seatings s where s.id = m.seating_id))
       and exists (select 1 from public.restaurant_tables where restaurant_id = h)
       and exists (select 1 from public.users where restaurant_id = h),
      'T13 FAIL the orphan case lost a run''s seating, or house A''s tables or accounts';
    r := pg_temp.mr_try(format(nest, format('delete from public.meal_runs where restaurant_id = %L', h)));
    assert r = 'ok', format('T13 FAIL a nested DELETE of runs whose house row is gone was refused: %s', r);
    assert not exists (select 1 from public.meal_runs where restaurant_id = h), 'T13 FAIL the nested DELETE left a run';
    raise exception 'T13 orphan undo';
  exception when raise_exception then
    get stacked diagnostics msg = message_text;
    if msg is distinct from 'T13 orphan undo' then
      raise;
    end if;
  end;
  assert exists (select 1 from public.restaurants where id = h), 'T13 FAIL the orphan case was not undone';
  assert (select count(*) from public.meal_runs where restaurant_id = h) = n,
    'T13 FAIL the orphan case did not put the runs back';
end $$;

-- T14 a house with no account; its one seating and its run are recorded by
-- house A's staff.
insert into public.restaurants (id, name, slug) values
  (pg_temp.mr('house_c'), 'Food PR5 house C', 'food-pr5-test-house-c');
insert into public.restaurant_tables (id, restaurant_id, label, seats) values
  (pg_temp.mr('t_c1'), pg_temp.mr('house_c'), 'PR5-C1', 2);
insert into public.floor_seatings (id, restaurant_id, table_id, seated_by, seated_at) values
  (pg_temp.mr('seat_c1'), pg_temp.mr('house_c'), pg_temp.mr('t_c1'), pg_temp.mr('u_a1'), now() - interval '1 hour');

do $$
declare
  r text;
  c uuid := pg_temp.mr('house_c');
  id1 uuid;
  nest text := 'insert into pg_temp.mr_nested (q) values (%L)';
begin
  insert into public.meal_runs (restaurant_id, seating_id, raised_by)
  values (c, pg_temp.mr('seat_c1'), pg_temp.mr('u_a1')) returning id into id1;
  assert not exists (select 1 from public.users where restaurant_id = c), 'T14 FAIL house C has an account';

  r := pg_temp.mr_try(format(nest, format('delete from public.meal_runs where id = %L', id1)));
  assert r = '23001', format('T14 FAIL a nested DELETE removed a run of a standing house with no account: %s', r);
  assert exists (select 1 from public.meal_runs where id = id1), 'T14 FAIL a refused nested DELETE removed the run';

  r := pg_temp.mr_try(format(nest, format('delete from public.restaurants where id = %L', c)));
  assert r = 'ok', format('T14 FAIL a house deleted from inside another trigger could not take its run: %s', r);
  assert not exists (select 1 from public.restaurants where id = c), 'T14 FAIL house C still stands';
  assert not exists (select 1 from public.meal_runs where restaurant_id = c), 'T14 FAIL the house''s run outlived it';
end $$;

rollback;
