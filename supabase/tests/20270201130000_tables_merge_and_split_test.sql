-- PR4 of the Floor Checker port (ADR 0345; the plan's PR4, on 2026-10-31
-- §2 PR4 of the docs lane's unpushed draft floor-checker.md).
-- Migration tables_merge_and_split adds floor_table_merges,
-- floor_table_merge_members and floor_table_merge_caretakers, and
-- floor_seatings.is_open with two keys. This file proves:
--
--   T1  RLS is on; each table carries exactly one policy, <t>_service_role,
--       TO service_role USING (true) WITH CHECK (true), and none names anon,
--       authenticated or public; anon/authenticated hold no privilege on any
--       of the three and each is refused at the table; service_role holds
--       SELECT, INSERT, UPDATE and DELETE, each asserted on its own (a list
--       passes when any one is held).
--   T2  an auth.users id that is not a public.users.user_id is refused on every
--       actor and caretaker column, and no merge foreign key reaches auth.users.
--   T3  merge (as service_role): a seated table and an empty one, each with its
--       own seating; one open seating per table holds through the merge; a
--       table is in one active merge; an active member's seating is open, so it
--       may be marked Paid but not left; orientation is one of three.
--   T4  split (as service_role): one UPDATE of split_at deactivates every member
--       and clears the orientation; the seatings may then leave; a split is
--       final; a split merge takes no active member.
--   T5  re-merge: the same tables merge again as a new merge; the old merge
--       keeps its inactive members; a left seating cannot rejoin; a split
--       merge's history may be written inactive; leave on a merged table is
--       split, then leave.
--   T6  the recursion case (checker 0015): every policy is the constant-true
--       service_role one, which reads no relation; a role subject to RLS,
--       granted every privilege, reads, writes and deletes nothing and never
--       gets "infinite recursion detected in policy"; service_role runs the
--       0006-shaped self-read.
--   T7  same-house: a member, caretaker or seating key naming another house's
--       merge, table or seating is refused, history rows included.
--   T8  deleting an account keeps the merge with the person nulled and drops
--       them from the co-caretakers; removing a person from the house (their
--       access row deleted, their users row's house cleared, as
--       MembersService.removeMember writes) leaves their caretaker row on an
--       active merge, which the migration's OWED TO THE PLAN item 4 names.
--   T9  deleting a seating takes its memberships with it, deleting a merge
--       takes its members, and a house with merges and no visits can still be
--       deleted.
--   T10 every stored comment on the floor's objects is its reviewed text.
--       The floor's objects: this migration's three tables and the six of
--       a_floor_has_sections_seatings_visits_and_assignments (PR3;
--       floor_seatings among them), with their columns, indexes,
--       constraints, triggers and policies; PR3's index
--       restaurant_tables_id_restaurant_key; and the two migrations' four
--       functions. This migration's six comments are pinned whole. Each of
--       PR3's twelve is pinned to its md5 on a build of supabase/migrations
--       without this migration (the pre-PR4 baseline). Any other comment on
--       those objects fails. So a sentence added, dropped or reworded in
--       this migration's comments fails, and so does a comment on another of
--       its objects, or one that overwrites, drops or adds to PR3's
--       (COMMENT ON TABLE floor_seatings, say). A later migration that
--       comments on these objects fails here until this list is updated.
--       This file runs on PGlite only; CI does not run supabase/tests. In
--       CI the claims row FLOOR-PR4-T10-LISTS-ARE-THE-MIGRATIONS-TEXT fails
--       when either list below differs from the COMMENT ON literals in the
--       two migrations, or when a COMMENT ON in any other migration or in
--       seed.sql names one of the nine tables or
--       restaurant_tables_id_restaurant_key, or a name beginning with one of
--       them (the four functions' names do). It does not see a comment on an
--       index of these tables whose name begins otherwise, nor one written
--       other than as a COMMENT ON in those files' code outside
--       single-quoted string literals (E'' ones included): a DO block that
--       runs EXECUTE on a single-quoted string holding COMMENT ON, or on
--       one built by format() or ||, is not seen by that row, though a
--       comment it stores on the floor's objects fails T10 here. A comment
--       on an object outside that set (a Mudavym table, say) is not seen
--       here; written as a COMMENT ON statement in this migration, it fails
--       the claims row FLOOR-PR4-COMMENTS-ARE-THE-REVIEWED-TEXT, and written
--       in another migration, no check sees it. Whether each pinned sentence
--       is true is the review's reading, not a check; T1-T9 test the rules
--       the sentences name.
--
-- Self-asserting: every block raises on a failure (assert -> P0004, or the
-- error itself), so `psql -v ON_ERROR_STOP=1 -f` stops at the first one. Run
-- it on a database built from supabase/migrations. It must FAIL on a build
-- without that migration (T1: the tables do not exist) and PASS with it. One
-- transaction, rolled back: it leaves nothing behind.

begin;

create temp table fm_fx (k text primary key, v uuid not null);
insert into fm_fx (k, v) values
  ('house_a',  'f4000000-0000-4000-8000-00000000000a'),
  ('house_b',  'f4000000-0000-4000-8000-00000000000b'),
  ('house_c',  'f4000000-0000-4000-8000-00000000000c'),
  ('a1',       'f5000000-0000-4000-8000-0000000000a1'),
  ('a2',       'f5000000-0000-4000-8000-0000000000a2'),
  ('gone',     'f5000000-0000-4000-8000-0000000000a9'),
  ('leaver',   'f5000000-0000-4000-8000-0000000000a8'),
  ('b1',       'f5000000-0000-4000-8000-0000000000b1'),
  ('c1',       'f5000000-0000-4000-8000-0000000000c1'),
  ('auth_only','f5000000-0000-4000-8000-0000000000ff'),
  ('t_a1',     'f6000000-0000-4000-8000-0000000000a1'),
  ('t_a2',     'f6000000-0000-4000-8000-0000000000a2'),
  ('t_a3',     'f6000000-0000-4000-8000-0000000000a3'),
  ('t_a4',     'f6000000-0000-4000-8000-0000000000a4'),
  ('t_b1',     'f6000000-0000-4000-8000-0000000000b1'),
  ('t_c1',     'f6000000-0000-4000-8000-0000000000c1'),
  ('t_c2',     'f6000000-0000-4000-8000-0000000000c2');

create function pg_temp.fm(key text) returns uuid language sql stable
  as $$ select v from pg_temp.fm_fx where k = key $$;

-- Runs one statement; returns 'ok', or its SQLSTATE and constraint name.
-- A refused statement is rolled back with its subtransaction.
create function pg_temp.fm_try(q text) returns text language plpgsql as $$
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

-- T3-T5 run as service_role, the gateway's role (ADR 0345, plan PR4).
-- (GRANT does not resolve the pg_temp alias: name the session's temp schema.)
do $$
begin
  execute format('grant usage on schema %I to service_role', pg_my_temp_schema()::regnamespace::text);
end $$;
grant select on pg_temp.fm_fx to service_role;

insert into public.restaurants (id, name, slug) values
  (pg_temp.fm('house_a'), 'Floor PR4 house A', 'floor-pr4-test-house-a'),
  (pg_temp.fm('house_b'), 'Floor PR4 house B', 'floor-pr4-test-house-b'),
  (pg_temp.fm('house_c'), 'Floor PR4 house C', 'floor-pr4-test-house-c');

insert into public.users (user_id, email, name, restaurant_id, role) values
  (pg_temp.fm('a1'),   'floor-pr4-a1@x.test',   'Floor A1',   pg_temp.fm('house_a'), 'staff'),
  (pg_temp.fm('a2'),   'floor-pr4-a2@x.test',   'Floor A2',   pg_temp.fm('house_a'), 'staff'),
  (pg_temp.fm('gone'), 'floor-pr4-gone@x.test', 'Floor Gone', pg_temp.fm('house_a'), 'staff'),
  (pg_temp.fm('leaver'), 'floor-pr4-leaver@x.test', 'Floor Leaver', pg_temp.fm('house_a'), 'staff'),
  (pg_temp.fm('b1'),   'floor-pr4-b1@x.test',   'Floor B1',   pg_temp.fm('house_b'), 'staff'),
  (pg_temp.fm('c1'),   'floor-pr4-c1@x.test',   'Floor C1',   pg_temp.fm('house_c'), 'manager');

-- A real auth.users row whose id is no public.users.user_id.
insert into auth.users (id, email) values (pg_temp.fm('auth_only'), 'floor-pr4-auth-only@x.test');

insert into public.restaurant_tables (id, restaurant_id, label, seats) values
  (pg_temp.fm('t_a1'), pg_temp.fm('house_a'), 'PR4-A1', 4),
  (pg_temp.fm('t_a2'), pg_temp.fm('house_a'), 'PR4-A2', 4),
  (pg_temp.fm('t_a3'), pg_temp.fm('house_a'), 'PR4-A3', 2),
  (pg_temp.fm('t_a4'), pg_temp.fm('house_a'), 'PR4-A4', 2),
  (pg_temp.fm('t_b1'), pg_temp.fm('house_b'), 'PR4-B1', 4),
  (pg_temp.fm('t_c1'), pg_temp.fm('house_c'), 'PR4-C1', 4),
  (pg_temp.fm('t_c2'), pg_temp.fm('house_c'), 'PR4-C2', 4);

-- T1 RLS on, one constant-true service_role policy, no client privilege; each
-- client role refused.
do $$
declare
  t text;
  r text;
  st text;
  msg text;
begin
  foreach t in array array['floor_table_merges', 'floor_table_merge_members', 'floor_table_merge_caretakers'] loop
    assert (select c.relrowsecurity from pg_class c where c.oid = ('public.' || t)::regclass),
      format('T1 FAIL %s has row level security off', t);
    assert (select count(*) from pg_policy p where p.polrelid = ('public.' || t)::regclass) = 1,
      format('T1 FAIL %s does not carry exactly one RLS policy', t);
    assert exists (
      select 1 from pg_policy p
       where p.polrelid = ('public.' || t)::regclass
         and p.polname = t || '_service_role'
         and p.polcmd = '*' and p.polpermissive
         and p.polroles = array['service_role'::regrole::oid]
         and pg_get_expr(p.polqual, p.polrelid) = 'true'
         and pg_get_expr(p.polwithcheck, p.polrelid) = 'true'),
      format('T1 FAIL %s has no %s_service_role policy FOR ALL TO service_role USING (true) WITH CHECK (true)', t, t);
    assert not exists (
      select 1 from pg_policy p
       where p.polrelid = ('public.' || t)::regclass
         and (0::oid = any (p.polroles)
              or 'anon'::regrole::oid = any (p.polroles)
              or 'authenticated'::regrole::oid = any (p.polroles))),
      format('T1 FAIL a policy on %s names anon, authenticated or public', t);
    -- One privilege per call: a list is true when any one is held.
    foreach r in array array['SELECT', 'INSERT', 'UPDATE', 'DELETE'] loop
      assert has_table_privilege('service_role', 'public.' || t, r),
        format('T1 FAIL service_role lacks %s on %s', r, t);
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

-- T2 actor and caretaker FKs go to public.users.
do $$
declare
  r text;
  m uuid;
  h uuid := pg_temp.fm('house_a');
  ao uuid := pg_temp.fm('auth_only');
begin
  assert not exists (
    select 1 from pg_constraint c
     where c.contype = 'f' and c.confrelid = 'auth.users'::regclass
       and c.conrelid in ('public.floor_table_merges'::regclass,
                          'public.floor_table_merge_members'::regclass,
                          'public.floor_table_merge_caretakers'::regclass)),
    'T2 FAIL a merge foreign key points at auth.users';

  r := pg_temp.fm_try(format(
    'insert into public.floor_table_merges (restaurant_id, created_by) values (%L, %L)', h, ao));
  assert r = '23503:floor_table_merges_created_by_fkey', format('T2 FAIL created_by took an auth.users id: %s', r);
  r := pg_temp.fm_try(format(
    'insert into public.floor_table_merges (restaurant_id, split_at, split_by) values (%L, now(), %L)', h, ao));
  assert r = '23503:floor_table_merges_split_by_fkey', format('T2 FAIL split_by took an auth.users id: %s', r);

  -- The same merge by a public.users id is accepted.
  insert into public.floor_table_merges (restaurant_id, created_by)
  values (h, pg_temp.fm('a1')) returning id into m;

  r := pg_temp.fm_try(format(
    'insert into public.floor_table_merge_caretakers (merge_id, restaurant_id, user_id) values (%L, %L, %L)', m, h, ao));
  assert r = '23503:floor_table_merge_caretakers_user_id_fkey', format('T2 FAIL a caretaker was an auth.users id: %s', r);
  r := pg_temp.fm_try(format(
    'insert into public.floor_table_merge_caretakers (merge_id, restaurant_id, user_id, added_by) values (%L, %L, %L, %L)',
    m, h, pg_temp.fm('a2'), ao));
  assert r = '23503:floor_table_merge_caretakers_added_by_fkey', format('T2 FAIL added_by took an auth.users id: %s', r);
  r := pg_temp.fm_try(format(
    'insert into public.floor_table_merge_caretakers (merge_id, restaurant_id, user_id, added_by) values (%L, %L, %L, %L)',
    m, h, pg_temp.fm('a2'), pg_temp.fm('a1')));
  assert r = 'ok', format('T2 FAIL a public.users caretaker was refused: %s', r);

  r := pg_temp.fm_try(format('delete from public.floor_table_merges where id = %L', m));
  assert r = 'ok', format('T2 FAIL a merge with a caretaker could not be deleted: %s', r);
  assert not exists (select 1 from public.floor_table_merge_caretakers where merge_id = m),
    'T2 FAIL deleting a merge left its caretakers';
end $$;

-- T3 merge, as service_role. Table A1 is seated; A2 is empty and joins with a
-- seating of its own that inherits A1's clock (checker D-04).
do $$
declare
  r text;
  h uuid := pg_temp.fm('house_a');
  a1 uuid := pg_temp.fm('a1');
  t1 uuid := pg_temp.fm('t_a1');
  t2 uuid := pg_temp.fm('t_a2');
  t3 uuid := pg_temp.fm('t_a3');
  t4 uuid := pg_temp.fm('t_a4');
  s1 uuid;
  s2 uuid;
  s3 uuid;
  s4 uuid;
  m uuid;
  m2 uuid;
  t0 timestamptz := now() - interval '40 minutes';
  ins_member text := 'insert into public.floor_table_merge_members (merge_id, restaurant_id, table_id, seating_id, joined_empty, active) values (%L, %L, %L, %L, %L, %L)';
begin
  execute 'set local role service_role';

  insert into public.floor_seatings (restaurant_id, table_id, waiter_id, seated_by, seated_at, party_size)
  values (h, t1, a1, a1, t0, 6) returning id into s1;
  insert into public.floor_seatings (restaurant_id, table_id, waiter_id, seated_by, seated_at, party_size)
  values (h, t2, a1, a1, t0, 6) returning id into s2;
  insert into public.floor_table_merges (restaurant_id, created_by, merge_orientation)
  values (h, a1, 'horizontal') returning id into m;
  insert into public.floor_table_merge_members (merge_id, restaurant_id, table_id, seating_id, joined_empty)
  values (m, h, t1, s1, false), (m, h, t2, s2, true);

  assert (select count(*) from public.floor_table_merge_members where merge_id = m and active) = 2,
    'T3 FAIL the merge does not hold two active members';
  assert (select active from public.floor_table_merges where id = m),
    'T3 FAIL a new merge is not active';

  -- One open seating per table holds through the merge: each member table
  -- carries its own, and a second party on either is refused.
  r := pg_temp.fm_try(format(
    'insert into public.floor_seatings (restaurant_id, table_id, seated_by) values (%L, %L, %L)', h, t2, a1));
  assert r = '23505:floor_seatings_one_open_per_table', format('T3 FAIL a second party sat at a merged table: %s', r);

  -- A table is in one active merge; a merge names a table once.
  insert into public.floor_seatings (restaurant_id, table_id, seated_by) values (h, t3, a1) returning id into s3;
  insert into public.floor_table_merges (restaurant_id, created_by) values (h, a1) returning id into m2;
  r := pg_temp.fm_try(format(ins_member, m2, h, t1, s1, false, true));
  assert r = '23505:floor_table_merge_members_one_active_per_table', format('T3 FAIL a table joined two active merges: %s', r);
  r := pg_temp.fm_try(format(ins_member, m, h, t1, s1, false, true));
  assert r = '23505:floor_table_merge_members_pkey', format('T3 FAIL a merge named a table twice: %s', r);

  -- active is the merge's, not the writer's: an inactive member of an active
  -- merge, and a member switched off by hand, are refused.
  r := pg_temp.fm_try(format(ins_member, m, h, t3, s3, false, false));
  assert r = '23503:floor_table_merge_members_merge_same_house_and_state', format('T3 FAIL an inactive member joined an active merge: %s', r);
  r := pg_temp.fm_try(format(
    'update public.floor_table_merge_members set active = false where merge_id = %L and table_id = %L', m, t2));
  assert r = '23503:floor_table_merge_members_merge_same_house_and_state', format('T3 FAIL a member left an active merge by hand: %s', r);

  -- An active member's seating is open: a seating that left cannot join.
  insert into public.floor_seatings (restaurant_id, table_id, seated_by, state, left_at)
  values (h, t4, a1, 'left', now()) returning id into s4;
  r := pg_temp.fm_try(format(ins_member, m2, h, t4, s4, false, true));
  assert r = '23503:floor_table_merge_members_seating_stays_open', format('T3 FAIL a left seating joined a merge: %s', r);
  -- A merged party may be marked Paid (still open, ADR 0347 D7)...
  r := pg_temp.fm_try(format(
    'update public.floor_seatings set state = %L, paid_at = now(), paid_by = %L where id = %L', 'paid', a1, s1));
  assert r = 'ok', format('T3 FAIL a merged seating could not be marked Paid: %s', r);
  -- ...but not left, nor deleted, while the merge stands: split first.
  r := pg_temp.fm_try(format(
    'update public.floor_seatings set state = %L, left_at = now(), left_by = %L where id = %L', 'left', a1, s1));
  assert r = '23503:floor_table_merge_members_seating_stays_open', format('T3 FAIL a merged seating left before the split: %s', r);
  r := pg_temp.fm_try(format('update public.floor_seatings set table_id = %L where id = %L', t3, s2));
  assert r like '23503:floor_table_merge_members_seating_%' or r = '23505:floor_seatings_one_open_per_table',
    format('T3 FAIL a merged seating moved to another table: %s', r);

  -- Orientation (checker 0014): one of three, or none.
  r := pg_temp.fm_try(format('update public.floor_table_merges set merge_orientation = %L where id = %L', 'sideways', m));
  assert r = '23514:floor_table_merges_orientation_known', format('T3 FAIL orientation sideways was accepted: %s', r);
  r := pg_temp.fm_try(format('update public.floor_table_merges set merge_orientation = %L where id = %L', 'vertical', m));
  assert r = 'ok', format('T3 FAIL an active merge could not turn vertical: %s', r);

  delete from public.floor_table_merges where id = m2;
  update public.floor_seatings set state = 'left', left_at = now() where id = s3;
  reset role;
end $$;

-- T4 split, as service_role. One UPDATE of split_at.
do $$
declare
  r text;
  n integer;
  h uuid := pg_temp.fm('house_a');
  a1 uuid := pg_temp.fm('a1');
  a2 uuid := pg_temp.fm('a2');
  t1 uuid := pg_temp.fm('t_a1');
  t2 uuid := pg_temp.fm('t_a2');
  t3 uuid := pg_temp.fm('t_a3');
  m uuid;
  s2 uuid;
  mg public.floor_table_merges;
begin
  execute 'set local role service_role';
  select merge_id into m from public.floor_table_merge_members where table_id = t1 and active;
  select seating_id into s2 from public.floor_table_merge_members where merge_id = m and table_id = t2;
  assert m is not null and s2 is not null, 'T4 FAIL the T3 merge is missing';

  -- The split itself: no orientation named, members not touched by hand.
  r := pg_temp.fm_try(format(
    'update public.floor_table_merges set split_at = now(), split_by = %L where id = %L', a2, m));
  assert r = 'ok', format('T4 FAIL the split was refused: %s', r);
  select * into mg from public.floor_table_merges where id = m;
  assert not mg.active and mg.merge_orientation is null and mg.split_by = a2,
    format('T4 FAIL the split merge reads active %s orientation %s', mg.active, mg.merge_orientation);
  assert not exists (select 1 from public.floor_table_merge_members where merge_id = m and active),
    'T4 FAIL a member stayed active after the split';
  assert (select count(*) from public.floor_table_merge_members where merge_id = m) = 2,
    'T4 FAIL the split lost its members'' history';
  -- The checker's belt-and-braces deactivate after a split is a no-op.
  update public.floor_table_merge_members set active = false where merge_id = m and active;
  get diagnostics n = row_count;
  assert n = 0, 'T4 FAIL a deactivate after the split found active members';

  -- The seatings are free again: the joined-empty one leaves (the gateway's
  -- D-04 reverse), the seated party stays, and the emptied table can be seated.
  r := pg_temp.fm_try(format(
    'update public.floor_seatings set state = %L, left_at = now(), left_by = %L where id = %L', 'left', a1, s2));
  assert r = 'ok', format('T4 FAIL the joined-empty seating could not leave after the split: %s', r);
  assert (select state from public.floor_seatings s
            join public.floor_table_merge_members mm on mm.seating_id = s.id
           where mm.merge_id = m and mm.table_id = t1) = 'paid',
    'T4 FAIL the seated party did not stay at its table through the split';
  r := pg_temp.fm_try(format(
    'insert into public.floor_seatings (restaurant_id, table_id, seated_by) values (%L, %L, %L)', h, t2, a1));
  assert r = 'ok', format('T4 FAIL the emptied table could not be seated after the split: %s', r);
  update public.floor_seatings set state = 'left', left_at = now() where table_id = t2 and state <> 'left';

  -- A split is final.
  r := pg_temp.fm_try(format('update public.floor_table_merges set split_at = null, split_by = null where id = %L', m));
  assert r = '23001', format('T4 FAIL a split merge was unsplit: %s', r);
  r := pg_temp.fm_try(format('update public.floor_table_merges set split_at = split_at + interval ''1 minute'' where id = %L', m));
  assert r = '23001', format('T4 FAIL a split time was rewritten: %s', r);
  r := pg_temp.fm_try(format('update public.floor_table_merges set merge_orientation = %L where id = %L', 'diagonal', m));
  assert r = '23514:floor_table_merges_split_has_no_orientation', format('T4 FAIL a split merge took an orientation: %s', r);
  r := pg_temp.fm_try(format(
    'update public.floor_table_merge_members set active = true where merge_id = %L and table_id = %L', m, t1));
  assert r = '23503:floor_table_merge_members_merge_same_house_and_state', format('T4 FAIL a split merge''s member was switched back on: %s', r);
  r := pg_temp.fm_try(format(
    'insert into public.floor_table_merge_members (merge_id, restaurant_id, table_id, seating_id) select %L, %L, %L, id from public.floor_seatings where table_id = %L and state <> %L',
    m, h, t3, t1, 'left'));
  assert r like '23503:floor_table_merge_members_%', format('T4 FAIL a split merge took an active member: %s', r);

  -- Who implies when, and a split follows its merge.
  r := pg_temp.fm_try(format('insert into public.floor_table_merges (restaurant_id, split_by) values (%L, %L)', h, a1));
  assert r = '23514:floor_table_merges_splitter_has_a_time', format('T4 FAIL split_by without split_at: %s', r);
  r := pg_temp.fm_try(format(
    'insert into public.floor_table_merges (restaurant_id, created_at, split_at) values (%L, now(), now() - interval ''1 minute'')', h));
  assert r = '23514:floor_table_merges_split_after_created', format('T4 FAIL a merge was split before it was made: %s', r);
  reset role;
end $$;

-- T5 re-merge: the same two tables, a new merge. The party at A1 is still
-- there (paid); A2 joins empty again with a new seating.
do $$
declare
  r text;
  h uuid := pg_temp.fm('house_a');
  a1 uuid := pg_temp.fm('a1');
  t1 uuid := pg_temp.fm('t_a1');
  t2 uuid := pg_temp.fm('t_a2');
  m_old uuid;
  m_new uuid;
  s1 uuid;
  s2_old uuid;
  s2_new uuid;
begin
  execute 'set local role service_role';
  select mm.merge_id, mm.seating_id into m_old, s1
    from public.floor_table_merge_members mm where mm.table_id = t1;
  select seating_id into s2_old from public.floor_table_merge_members where merge_id = m_old and table_id = t2;

  insert into public.floor_table_merges (restaurant_id, created_by) values (h, a1) returning id into m_new;
  -- A seating that left cannot rejoin.
  r := pg_temp.fm_try(format(
    'insert into public.floor_table_merge_members (merge_id, restaurant_id, table_id, seating_id, joined_empty) values (%L, %L, %L, %L, true)',
    m_new, h, t2, s2_old));
  assert r = '23503:floor_table_merge_members_seating_stays_open', format('T5 FAIL a left seating rejoined: %s', r);

  insert into public.floor_seatings (restaurant_id, table_id, waiter_id, seated_by)
  values (h, t2, a1, a1) returning id into s2_new;
  r := pg_temp.fm_try(format(
    'insert into public.floor_table_merge_members (merge_id, restaurant_id, table_id, seating_id, joined_empty) values (%L, %L, %L, %L, false), (%L, %L, %L, %L, true)',
    m_new, h, t1, s1, m_new, h, t2, s2_new));
  assert r = 'ok', format('T5 FAIL the tables could not merge again after a split: %s', r);

  assert (select count(*) from public.floor_table_merge_members where table_id = t1) = 2
     and (select count(*) from public.floor_table_merge_members where table_id = t1 and active) = 1
     and (select merge_id from public.floor_table_merge_members where table_id = t1 and active) = m_new,
    'T5 FAIL A1 does not hold one old inactive and one new active membership';
  assert not exists (select 1 from public.floor_table_merge_members where merge_id = m_old and active),
    'T5 FAIL the re-merge switched the old merge back on';

  -- A split merge's history may be written inactive (an import).
  r := pg_temp.fm_try(format(
    'insert into public.floor_table_merge_members (merge_id, restaurant_id, table_id, seating_id, active) values (%L, %L, %L, %L, false)',
    m_old, h, pg_temp.fm('t_a3'),
    (select id from public.floor_seatings where table_id = pg_temp.fm('t_a3') limit 1)));
  assert r = 'ok', format('T5 FAIL an inactive member of a split merge was refused: %s', r);

  -- Leave on a merged table: split, then leave (the checker's leave, in order).
  update public.floor_table_merges set split_at = now(), split_by = a1 where id = m_new;
  update public.floor_seatings set state = 'left', left_at = now(), left_by = a1 where id in (s1, s2_new);
  assert not exists (select 1 from public.floor_seatings where table_id in (t1, t2) and is_open),
    'T5 FAIL a table kept an open seating after split and leave';
  reset role;
end $$;

-- T6 the recursion case (checker 0015). 0006 wrote member policies that read
-- the members table; Postgres re-applied RLS inside them and refused every
-- write with 42P17. Here: the only policy is TO service_role USING (true),
-- which reads no relation; a role subject to RLS, holding every privilege,
-- matches no policy, so it reads, writes and deletes nothing without
-- recursing.
do $$
declare
  r text;
  n integer;
  st text;
  msg text;
  h uuid := pg_temp.fm('house_a');
  t4 uuid := pg_temp.fm('t_a4');
  m uuid;
  s uuid;
begin
  assert not exists (
    select 1 from pg_policy p
     where p.polrelid in ('public.floor_table_merges'::regclass,
                          'public.floor_table_merge_members'::regclass,
                          'public.floor_table_merge_caretakers'::regclass)
       and not (p.polroles = array['service_role'::regrole::oid]
                and pg_get_expr(p.polqual, p.polrelid) = 'true'
                and pg_get_expr(p.polwithcheck, p.polrelid) = 'true')),
    'T6 FAIL a merge table carries a policy that could recurse or admit another role';
  assert not exists (
    select 1 from pg_proc p
     where p.pronamespace = 'public'::regnamespace
       and p.proname in ('is_manager', 'current_restaurant_id', 'can_merge_split_for_tables',
                         'can_create_table_merge', 'merge_member_table_ids',
                         'can_write_merge_member', 'can_mutate_table_merge')),
    'T6 FAIL a checker authorisation helper was carried over';

  select merge_id into m from public.floor_table_merge_members where table_id = pg_temp.fm('t_a1') limit 1;
  select id into s from public.floor_seatings where table_id = t4 limit 1;
  -- A caretaker row, so the probe's caretaker read has something to miss.
  insert into public.floor_table_merge_caretakers (merge_id, restaurant_id, user_id)
  values (m, h, pg_temp.fm('a1'));

  create role fm_pr4_rls_probe nologin noinherit;
  grant usage on schema public to fm_pr4_rls_probe;
  grant select, insert, update, delete on public.floor_table_merges,
    public.floor_table_merge_members, public.floor_table_merge_caretakers to fm_pr4_rls_probe;

  st := 'ok';
  msg := '';
  begin
    set local role fm_pr4_rls_probe;
    -- 0006's shape: a member read that reads the members of its own merge.
    select count(*) into n from public.floor_table_merge_members mm
     where mm.table_id = any (select x.table_id from public.floor_table_merge_members x
                               where x.merge_id = mm.merge_id);
    assert n = 0, format('T6 FAIL a role no policy names read %s member rows', n);
    select count(*) into n from public.floor_table_merges;
    assert n = 0, format('T6 FAIL a role no policy names read %s merges', n);
    update public.floor_table_merges set split_at = now() where id = m;
    get diagnostics n = row_count;
    assert n = 0, 'T6 FAIL a role no policy names split a merge';
    update public.floor_table_merge_members set joined_empty = not joined_empty where merge_id = m;
    get diagnostics n = row_count;
    assert n = 0, 'T6 FAIL a role no policy names changed a member';
    delete from public.floor_table_merge_members where merge_id = m;
    get diagnostics n = row_count;
    assert n = 0, 'T6 FAIL a role no policy names deleted a member';
    delete from public.floor_table_merges where id = m;
    get diagnostics n = row_count;
    assert n = 0, 'T6 FAIL a role no policy names deleted a merge';
    select count(*) into n from public.floor_table_merge_caretakers;
    assert n = 0, format('T6 FAIL a role no policy names read %s caretakers', n);
    insert into public.floor_table_merge_members (merge_id, restaurant_id, table_id, seating_id, active)
    values (m, h, t4, s, false);
  exception when others then
    get stacked diagnostics st = returned_sqlstate, msg = message_text;
  end;
  reset role;
  assert st = '42501' and strpos(msg, 'row-level security') > 0,
    format('T6 FAIL a member write under RLS was not the default deny: %s %s', st, msg);

  -- service_role, the gateway's role, runs the same self-read and sees rows.
  execute 'set local role service_role';
  select count(*) into n from public.floor_table_merge_members mm
   where mm.table_id = any (select x.table_id from public.floor_table_merge_members x
                             where x.merge_id = mm.merge_id);
  reset role;
  assert n >= 4, format('T6 FAIL service_role read %s member rows through the self-read', n);
end $$;

-- T7 same-house keys, history rows included.
do $$
declare
  r text;
  ha uuid := pg_temp.fm('house_a');
  hb uuid := pg_temp.fm('house_b');
  m_a uuid;
  m_a_split uuid;
  m_b uuid;
  s_a uuid;
  s_a_other uuid;
  s_b uuid;
  ins_member text := 'insert into public.floor_table_merge_members (merge_id, restaurant_id, table_id, seating_id, active) values (%L, %L, %L, %L, %L)';
begin
  insert into public.floor_table_merges (restaurant_id) values (ha) returning id into m_a;
  insert into public.floor_table_merges (restaurant_id, split_at) values (ha, now()) returning id into m_a_split;
  insert into public.floor_table_merges (restaurant_id) values (hb) returning id into m_b;
  insert into public.floor_seatings (restaurant_id, table_id, seated_by)
  values (ha, pg_temp.fm('t_a4'), pg_temp.fm('a1')) returning id into s_a;
  select id into s_a_other from public.floor_seatings where table_id = pg_temp.fm('t_a1') limit 1;
  insert into public.floor_seatings (restaurant_id, table_id, seated_by)
  values (hb, pg_temp.fm('t_b1'), pg_temp.fm('b1')) returning id into s_b;

  -- An active member naming another house's table and seating.
  r := pg_temp.fm_try(format(ins_member, m_a, ha, pg_temp.fm('t_b1'), s_b, true));
  assert r like '23503:floor_table_merge_members_seating_%', format('T7 FAIL house A merged house B''s table: %s', r);
  -- A member of house B's merge written as house A's.
  r := pg_temp.fm_try(format(ins_member, m_b, ha, pg_temp.fm('t_a4'), s_a, true));
  assert r = '23503:floor_table_merge_members_merge_same_house_and_state', format('T7 FAIL house A joined house B''s merge: %s', r);
  -- History rows (inactive, on a split merge) obey the same keys: another
  -- house's seating, or another table's seating in the same house.
  r := pg_temp.fm_try(format(ins_member, m_a_split, ha, pg_temp.fm('t_b1'), s_b, false));
  assert r = '23503:floor_table_merge_members_seating_is_the_tables', format('T7 FAIL a history row named house B''s seating: %s', r);
  r := pg_temp.fm_try(format(ins_member, m_a_split, ha, pg_temp.fm('t_a4'), s_a_other, false));
  assert r = '23503:floor_table_merge_members_seating_is_the_tables', format('T7 FAIL a history row named another table''s seating: %s', r);
  r := pg_temp.fm_try(format(ins_member, m_a_split, ha, pg_temp.fm('t_a4'), s_a, false));
  assert r = 'ok', format('T7 FAIL a history row of the table''s own seating was refused: %s', r);
  -- A caretaker of house B's merge written as house A's.
  r := pg_temp.fm_try(format(
    'insert into public.floor_table_merge_caretakers (merge_id, restaurant_id, user_id) values (%L, %L, %L)', m_b, ha, pg_temp.fm('a1')));
  assert r = '23503:floor_table_merge_caretakers_merge_same_house', format('T7 FAIL house A co-cared for house B''s merge: %s', r);
  -- Positive control: the active member inside its own house.
  r := pg_temp.fm_try(format(ins_member, m_a, ha, pg_temp.fm('t_a4'), s_a, true));
  assert r = 'ok', format('T7 FAIL a table could not join its own house''s merge: %s', r);
end $$;

-- T8 deleting an account keeps the merge, nulls the person, drops the
-- co-caretaker row (ADR 0242:18).
do $$
declare
  r text;
  h uuid := pg_temp.fm('house_a');
  g uuid := pg_temp.fm('gone');
  m uuid;
begin
  insert into public.floor_table_merges (restaurant_id, created_by, split_at, split_by)
  values (h, g, now(), g) returning id into m;
  insert into public.floor_table_merge_caretakers (merge_id, restaurant_id, user_id, added_by)
  values (m, h, g, pg_temp.fm('a1')), (m, h, pg_temp.fm('a2'), g);

  r := pg_temp.fm_try(format('delete from public.users where user_id = %L', g));
  assert r = 'ok', format('T8 FAIL an account with merge history could not be deleted: %s', r);
  assert (select created_by is null and split_by is null and split_at is not null
            from public.floor_table_merges where id = m),
    'T8 FAIL the merge was not kept with its people nulled';
  assert not exists (select 1 from public.floor_table_merge_caretakers where user_id = g),
    'T8 FAIL the deleted person stayed a co-caretaker';
  assert (select added_by is null from public.floor_table_merge_caretakers where merge_id = m and user_id = pg_temp.fm('a2')),
    'T8 FAIL a caretaker the deleted person added was not kept with added_by nulled';

  -- Removing a person from the house is not deleting the account: their
  -- caretaker row on an active merge stays (OWED TO THE PLAN, item 4). The
  -- two writes are the database half of MembersService.removeMember.
  insert into public.user_restaurant_access (user_id, restaurant_id, role)
  values (pg_temp.fm('leaver'), h, 'staff');
  insert into public.floor_table_merges (restaurant_id, created_by) values (h, pg_temp.fm('a1'))
  returning id into m;
  insert into public.floor_table_merge_caretakers (merge_id, restaurant_id, user_id, added_by)
  values (m, h, pg_temp.fm('leaver'), pg_temp.fm('a1'));
  r := pg_temp.fm_try(format('update public.users set restaurant_id = null where user_id = %L', pg_temp.fm('leaver')));
  assert r = 'ok', format('T8 FAIL clearing the leaver''s house failed: %s', r);
  r := pg_temp.fm_try(format('delete from public.user_restaurant_access where user_id = %L and restaurant_id = %L', pg_temp.fm('leaver'), h));
  assert r = 'ok', format('T8 FAIL deleting the leaver''s access row failed: %s', r);
  assert exists (select 1 from public.floor_table_merge_caretakers c join public.floor_table_merges g on g.id = c.merge_id
                  where c.user_id = pg_temp.fm('leaver') and g.active),
    'T8 FAIL a rule now ends a leaver''s caretaker row; the migration''s OWED item 4 and the user_id comment say none does';
end $$;

-- T9 a seating's deletion takes its memberships, active and history, with it;
-- and a house with merges, members, caretakers and seatings, and no visits, can
-- be deleted (PR3 cascades the seatings; a NO ACTION member key would refuse).
do $$
declare
  r text;
  h uuid := pg_temp.fm('house_c');
  m uuid;
  m2 uuid;
  s1 uuid;
  s2 uuid;
  s3 uuid;
begin
  assert (select count(*) from pg_constraint c
           where c.conrelid = 'public.floor_table_merge_members'::regclass
             and c.confrelid = 'public.floor_seatings'::regclass
             and c.contype = 'f' and c.confdeltype = 'c') = 2,
    'T9 FAIL a member key to floor_seatings does not cascade on delete';

  insert into public.floor_seatings (restaurant_id, table_id) values (h, pg_temp.fm('t_c1')) returning id into s1;
  insert into public.floor_seatings (restaurant_id, table_id) values (h, pg_temp.fm('t_c2')) returning id into s2;
  insert into public.floor_table_merges (restaurant_id, split_at) values (h, now()) returning id into m2;
  insert into public.floor_table_merge_members (merge_id, restaurant_id, table_id, seating_id, active)
  values (m2, h, pg_temp.fm('t_c1'), s1, false), (m2, h, pg_temp.fm('t_c2'), s2, false);
  insert into public.floor_table_merges (restaurant_id) values (h) returning id into m;
  insert into public.floor_table_merge_members (merge_id, restaurant_id, table_id, seating_id)
  values (m, h, pg_temp.fm('t_c1'), s1), (m, h, pg_temp.fm('t_c2'), s2);
  insert into public.floor_table_merge_caretakers (merge_id, restaurant_id, user_id) values (m, h, pg_temp.fm('c1'));

  -- A seating that is an active member of m and a history member of m2.
  r := pg_temp.fm_try(format('delete from public.floor_seatings where id = %L', s2));
  assert r = 'ok', format('T9 FAIL a seating in a merge could not be deleted: %s', r);
  assert not exists (select 1 from public.floor_table_merge_members where seating_id = s2)
     and (select count(*) from public.floor_table_merge_members where seating_id = s1) = 2,
    'T9 FAIL deleting a seating did not take exactly its memberships';
  -- A history-only seating (the stays_open key does not bind it).
  insert into public.floor_seatings (restaurant_id, table_id, state, left_at)
  values (h, pg_temp.fm('t_c2'), 'left', now()) returning id into s3;
  insert into public.floor_table_merge_members (merge_id, restaurant_id, table_id, seating_id, active)
  values (m2, h, pg_temp.fm('t_c2'), s3, false);
  r := pg_temp.fm_try(format('delete from public.floor_seatings where id = %L', s3));
  assert r = 'ok' and not exists (select 1 from public.floor_table_merge_members where seating_id = s3),
    format('T9 FAIL a history member''s seating was not deleted with its row: %s', r);

  -- Deleting a merge takes its members, not their seatings.
  r := pg_temp.fm_try(format('delete from public.floor_table_merges where id = %L', m2));
  assert r = 'ok', format('T9 FAIL a merge with members could not be deleted: %s', r);
  assert not exists (select 1 from public.floor_table_merge_members where merge_id = m2)
     and exists (select 1 from public.floor_seatings where id = s1)
     and exists (select 1 from public.floor_table_merge_members where merge_id = m and seating_id = s1),
    'T9 FAIL deleting a merge did not take exactly its members';

  r := pg_temp.fm_try(format('delete from public.restaurants where id = %L', h));
  assert r = 'ok', format('T9 FAIL a house with merges could not be deleted: %s', r);
  assert not exists (select 1 from public.floor_table_merges where restaurant_id = h)
     and not exists (select 1 from public.floor_table_merge_members where restaurant_id = h)
     and not exists (select 1 from public.floor_table_merge_caretakers where restaurant_id = h),
    'T9 FAIL a deleted house left merge rows behind';
end $$;

-- T10 every stored comment on the floor's objects is its reviewed text. A
-- stored comment changes only through a migration, so it states only what
-- this migration makes true and names no code that is not yet written (PR3's
-- review, round 3). An allow-list of phrases or a deny-list of words cannot
-- hold that ("the floor service checks it" passes both); a whole-text pin
-- can: any added, dropped or reworded sentence fails here. The sweep reads
-- every comment on this migration's objects and on PR3's (the list in the
-- header), so a new comment on a column, index, constraint, trigger or policy
-- of either fails too, and so does one that changes a comment PR3 wrote.
create temp table fm_comment_want (obj text primary key, want text not null);
insert into fm_comment_want (obj, want) values
  ('floor_seatings.is_open',
   $w$state <> 'left', generated. An active floor_table_merge_members row points at (id, table_id, restaurant_id, true) through floor_table_merge_members_seating_stays_open, so an active merge's seating cannot leave until the merge is split.$w$),
  ('floor_table_merges',
   $w$Tables merged into one party (ADR 0345's reuse map: the checker's table_merges become a floor table). Active while split_at is null; a split is final and clears merge_orientation (horizontal | vertical | diagonal, checker 0014). Members in floor_table_merge_members, co-caretakers in floor_table_merge_caretakers; the primary caretaker is each member seating's waiter_id and the tables' assignments (checker 0016). No database rule checks who may merge or split, so the code that writes these rows must. RLS on, one policy (floor_table_merges_service_role, TO service_role): service_role only.$w$),
  ('floor_table_merges_split_is_final()',
   $w$Refuses changing or clearing floor_table_merges.split_at once set (restrict_violation): a split is final, and re-merging is a new merge. Clears merge_orientation as a merge is split. ADR 0345; checker 0006 and 0014.$w$),
  ('floor_table_merge_members',
   $w$A table in a merge, with its own seating (checker 0003: each table keeps its seating, so PR3's one open seating per table holds through a merge). active equals the merge's, cascaded on split (checker 0006's trigger, as a foreign key); a table is in one active merge at most (checker 0004). An active member's seating is open: it may be marked Paid, and it cannot leave until its merge is split. joined_empty marks a seating made at merge time; no database rule leaves it on split, so the code that splits must. RLS on, one policy (floor_table_merge_members_service_role, TO service_role, USING (true)): service_role only, and no policy reads the members table, so 0015's policy recursion has nothing to recurse in.$w$),
  ('floor_table_merge_caretakers',
   $w$Co-caretakers of a merged party, besides the primary on the member seatings and assignments (checker 0016's meta.additional_waiter_ids, a row per person so an account deletion removes the person, ADR 0242:18). RLS on, one policy (floor_table_merge_caretakers_service_role, TO service_role): service_role only.$w$),
  ('floor_table_merge_caretakers.user_id',
   $w$A co-caretaker of the merge. The foreign key proves only that the person exists, not that they belong to this house; no database rule checks membership, so the code that writes this column must. The row is deleted with the person's account (ADR 0242:18); no database rule deletes it when the person is removed from the house.$w$);

-- The pre-PR4 baseline: the md5 of each stored comment the sweep below reads
-- on a build of supabase/migrations without this migration (PR3 head
-- 076e581bf merged here). That build has these twelve, all written by PR3,
-- and no other comment on an object in the sweep. The same twelve come from
-- PR3's migration source: the md5 of each COMMENT ON literal there, with ''
-- read as ', keyed as below. The claims row
-- FLOOR-PR4-T10-LISTS-ARE-THE-MIGRATIONS-TEXT computes them that way in CI
-- and fails when this list differs. Run by hand from the repo root, its
-- verify prints them as rows for this list. The PR that trips it updates
-- this list (the executor's call under the founder's 2026-10-31T16:57:09Z
-- delegation). A comment this migration writes cannot enter the list that
-- way, since the verify reads only PR3's file for it.
create temp table fm_comment_base (obj text primary key, md5 text not null);
insert into fm_comment_base (obj, md5) values
  ('floor_seatings', 'b09ad9548221dd6a818e021ef1e49792'),
  ('floor_seatings.leave_kind', 'f78ecb0cc585c11a46f0dd03139b5b63'),
  ('floor_seatings.waiter_id', '69f7ddd7f9136006823cf3830011790b'),
  ('floor_sections', '3052bd96673a4f06173f9e4e1abe0d2d'),
  ('floor_settings', '6d7d1ff3708240a5672dd6cb3ec43817'),
  ('floor_table_assignments', 'be945a691331337a2e7058bb48b51f3b'),
  ('floor_table_assignments.user_id', '9c172ae39ea7dd1191e054824d7a0aec'),
  ('floor_table_assignments_do_not_overlap()', '167e0e2d1437351ee0cfd0d05eb86611'),
  ('floor_table_assignments_name_a_person()', '723f16958940bc10ba363cc966774aa5'),
  ('floor_table_sections', 'a90bd20da0408bb24c269409c1e814da'),
  ('floor_visits', '9816d734f39f5aa8896056b3048d8b61'),
  ('floor_visits_are_append_only()', '27eb0e82fe5fea4c836c7cfa8ae089bc');

do $$
declare
  n text;
  c text;
  w text;
  b text;
  seen int := 0;
begin
  for n, c, w, b in
    with rel as (
      select r::oid as oid from unnest(array[
        'public.floor_sections', 'public.floor_table_sections', 'public.floor_seatings',
        'public.floor_visits', 'public.floor_table_assignments', 'public.floor_settings',
        'public.floor_table_merges', 'public.floor_table_merge_members',
        'public.floor_table_merge_caretakers']::regclass[]) r
    ), fn as (
      select f::oid as oid from unnest(array[
        'public.floor_visits_are_append_only()', 'public.floor_table_assignments_do_not_overlap()',
        'public.floor_table_assignments_name_a_person()', 'public.floor_table_merges_split_is_final()']::regprocedure[]) f
    ), mine as (
      select case
               when d.classoid = 'pg_class'::regclass and d.objsubid > 0 then cl.relname || '.' || a.attname
               when d.classoid = 'pg_class'::regclass then cl.relname
               when d.classoid = 'pg_proc'::regclass then p.proname || '()'
               when d.classoid = 'pg_constraint'::regclass then 'constraint ' || co.conname
               when d.classoid = 'pg_trigger'::regclass then 'trigger ' || tg.tgname
               when d.classoid = 'pg_policy'::regclass then 'policy ' || po.polname
             end as obj,
             d.description
        from pg_description d
        left join pg_class cl on d.classoid = 'pg_class'::regclass and cl.oid = d.objoid
        left join pg_attribute a on a.attrelid = cl.oid and a.attnum = d.objsubid and d.objsubid > 0
        left join pg_proc p on d.classoid = 'pg_proc'::regclass and p.oid = d.objoid
        left join pg_constraint co on d.classoid = 'pg_constraint'::regclass and co.oid = d.objoid
        left join pg_trigger tg on d.classoid = 'pg_trigger'::regclass and tg.oid = d.objoid
        left join pg_policy po on d.classoid = 'pg_policy'::regclass and po.oid = d.objoid
       where cl.oid in (select oid from rel)
          or cl.oid in (select i.indexrelid from pg_index i where i.indrelid in (select oid from rel))
          or cl.oid = 'public.restaurant_tables_id_restaurant_key'::regclass
          or p.oid in (select oid from fn)
          or co.conrelid in (select oid from rel)
          or tg.tgrelid in (select oid from rel)
          or po.polrelid in (select oid from rel)
    ), k as (
      select obj from mine union select obj from fm_comment_want union select obj from fm_comment_base
    )
    select k.obj, m.description, x.want, bl.md5
      from k
      left join mine m on m.obj = k.obj
      left join fm_comment_want x on x.obj = k.obj
      left join fm_comment_base bl on bl.obj = k.obj
  loop
    if w is not null then
      assert c is not distinct from w,
        format('T10 FAIL the stored comment on %s is not its reviewed text: %s', n, coalesce(c, '(none)'));
    elsif b is not null then
      assert md5(c) is not distinct from b,
        format('T10 FAIL the stored comment on %s is not the one PR3 wrote (pre-PR4 baseline): %s', n, coalesce(c, '(none)'));
    else
      assert false,
        format('T10 FAIL %s carries a stored comment that is not pinned here: %s', n, c);
    end if;
    seen := seen + 1;
  end loop;
  assert seen = (select count(*) from fm_comment_want) + (select count(*) from fm_comment_base),
    format('T10 FAIL the sweep saw %s comments, not the %s pinned', seen,
           (select count(*) from fm_comment_want) + (select count(*) from fm_comment_base));
end $$;

rollback;
