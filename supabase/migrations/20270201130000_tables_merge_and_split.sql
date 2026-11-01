-- Tables merge and split.
--
-- PR4 of the Floor Checker port into Mudavym (ADR 0345; the plan's PR4, which
-- on 2026-10-31 is §2 PR4 of the docs lane's unpushed draft
-- .planning/08-softwares/floor-checker.md, as OWED TO THE PLAN below says).
-- Three new tables, every row scoped to a house (restaurant_id), none
-- readable or writable by a client key:
--
--   floor_table_merges            a merge of tables into one party (checker
--                                 0003, 0006, 0014), split once, never unsplit
--   floor_table_merge_members     which table, with which of its seatings, is in
--                                 a merge (checker 0003, 0004)
--   floor_table_merge_caretakers  co-caretakers of a big party (checker 0016,
--                                 which kept them as ids in a jsonb meta)
--
-- and, on PR3's floor_seatings, one generated column (is_open) and two unique
-- keys the members point at. Additive only; migrations auto-apply to
-- production on merge.
--
-- The version is provisional: it is renumbered past main's newest at merge.
-- Cite this file by its slug.
--
-- The checker's model, kept (checker 0003_table_merges.sql:3-8;
-- app/merge-actions.ts:186, :476): every member table keeps its OWN seating,
-- so per-table history survives a split and PR3's one open seating per table
-- (floor_seatings_one_open_per_table) holds through a merge. An empty table
-- that joins gets a seating of its own that inherits the seated party's clock
-- (joined_empty). No column names a "primary" seating: the group's clock is
-- derived (non-joined-empty first, then earliest seated_at; checker
-- lib/floor-merge.ts:184, lib/data.ts:337-358), which is floor-core's (PR2).
--
-- What is not carried over, and why:
--   * is_manager(), current_restaurant_id(), can_merge_split_for_tables(),
--     can_create_table_merge() (checker 0006) and the SECURITY DEFINER helpers
--     0015 added to escape 0006's policy recursion. Mudavym's gateway reads and
--     writes with service_role, so no database rule checks who may merge or
--     split; the code that writes these rows must (plan PR8: merge acts take
--     @Roles("owner","manager","staff") plus a server-side check that the
--     caller holds or covers the table). No such code exists yet.
--   * Every client-facing RLS policy (0006's member and manager policies, the
--     ones 0015 had to patch). Each table here carries the house's one policy
--     instead: <table>_service_role, FOR ALL TO service_role USING (true) WITH
--     CHECK (true), as 20260925160500_a_preference_is_kept_once_per_person_per_
--     house.sql:125-131 and PR3 do (the plan's §2 rule for every new table).
--     It reads no other relation, so nothing can recurse (the 0015 bug,
--     "infinite recursion detected in policy for relation
--     table_merge_members", came from member policies that read the members
--     table), and only service_role ever evaluates it: any other role subject
--     to RLS matches no policy and reads and writes nothing.
--   * The supabase_realtime publication (checker 0003): the gateway socket
--     replaces it (plan PR8).
--   * The split trigger as a trigger (checker 0006:13-31). It becomes a
--     referential action: floor_table_merges.active is generated from split_at,
--     and the members' foreign key carries it ON UPDATE CASCADE, so setting
--     split_at deactivates every member in the same statement. Unlike a
--     trigger, a member insert racing a split is serialised by the foreign
--     key's own row locks, and the invariant "a member is active exactly when
--     its merge is not split" holds by construction.
--
-- Rules every table here follows (PR3's "Rules every table here follows" list
-- in a_floor_has_sections_seatings_visits_and_assignments, cited by slug and
-- heading because that file's version and line numbers both move):
--   * restaurant_id NOT NULL; every cross-table key carries it, so a row in one
--     house naming another house's merge, table or seating is refused.
--   * Actor FKs go to public.users(user_id), never auth.users, ON DELETE SET
--     NULL (ADR 0242:18, the "Delete account" row).
--   * RLS on; exactly one policy, <table>_service_role, TO service_role with
--     USING (true) WITH CHECK (true), and none naming anon, authenticated or
--     public; REVOKE ALL from public, anon and authenticated; explicit grants
--     to service_role.
--   * A person FK proves the person exists, not that they belong to the house,
--     and no rule in this file checks membership. The one subject column here,
--     floor_table_merge_caretakers.user_id, needs a house-membership check,
--     with a test, in the code that writes it. No such code exists yet. Its
--     owner is the plan's PR8 (the merge acts); OWED TO THE PLAN below says
--     where the plan stands. The audit-actor columns (created_by, split_by,
--     added_by) name whoever tapped, and need no such check.
--   * A stored COMMENT changes only through a migration, so each one here
--     states only what this migration makes true, and names no code that is
--     not yet written (PR3's review, round 3). T10 of this file's test pins
--     each of the six stored comments here to its reviewed text, and fails
--     on any other comment on this file's objects or PR3's, an overwrite of
--     one of PR3's included; it runs on PGlite only, since CI does not run
--     supabase/tests. A comment here on any other object is not seen by
--     T10. In CI the claims row FLOOR-PR4-COMMENTS-ARE-THE-REVIEWED-TEXT
--     reads this file's code, with comments and plain string literals set
--     aside and dollar-quoted bodies read as SQL, and fails on a seventh
--     COMMENT ON there, in any case or spacing; on CREATE, ALTER, DROP,
--     GRANT, REVOKE, COMMENT, EXECUTE or TRUNCATE inside a dollar-quoted
--     body; on a DO block or function whose body is a plain string; and on
--     pg_description named there. It reads no other migration.
--
-- OWED TO THE PLAN, NOT DONE HERE. The docs lane owns the Floor Checker
-- plan, which is not in this branch. On 2026-10-31 it is on no branch of
-- origin, as fetched that day. The docs lane's local, unpushed draft of it
-- (branch docs/floor-checker-is-a-mudavym-software, commit 88c30917a) is
-- the one file .planning/08-softwares/floor-checker.md. Its PR8 gives the
-- merge acts @Roles("owner","manager","staff") and a server-side check that
-- the caller holds or covers the table, and names each of the four items
-- below. The draft may be split into other files before it lands, so this
-- header does not say where PR8 will be. Each item below is a duty this
-- migration leaves to the code that writes these rows. The claims row
-- FLOOR-PR4-OWED-ITEMS-AWAIT-THE-PLAN fails the build in the first tree
-- that holds both it and the opening line of a PR8 entry (one that begins
-- **PR8. or a Markdown heading that begins PR8) in a .md file under
-- .planning whose name contains floor. The PR that brings them together
-- reads that PR8 against these four. That each belongs to PR8, which owns
-- the merge acts and Leave, and that tripwire, are the executor's call
-- under the founder's 2026-10-31T16:57:09Z delegation.
--   1. The caretaker membership check. A merge act writes
--      floor_table_merge_caretakers.user_id only for a member of the house,
--      with a test that a person from another house is refused (section 4).
--      Owed: that line, and that test, in the plan's PR8.
--   2. Split, then leave, in ONE transaction. Leave on a merged table splits
--      the merge first, then leaves each member seating, and both run in one
--      transaction, so a leave that fails part-way leaves the merge as it
--      was rather than split with its seatings still open.
--      seating_stays_open (section 3) refuses a seating that leaves while its
--      merge is active; no database rule makes the two one transaction. The
--      checker's leave closes every member seating and auto-splits
--      (app/actions.ts:298-320). Owed: a line in the plan's PR8.
--   3. A split leaves the joined_empty seatings, so those tables return to
--      empty, and keeps the others seated (checker
--      app/merge-actions.ts:475-528). No database rule does it (section 3).
--      Owed: a line in the plan's PR8.
--   4. Removing a person from a house (MembersService.removeMember, which
--      hands a rostered person to TeamService.removeFromHouse) leaves their
--      floor_table_merge_caretakers rows on that house's active merges: no
--      rule here ends them, and the user_id cascade fires only when the
--      account is deleted (section 4; T8 of the test). The removal path
--      ends them. Owed: a line in the plan's PR8.

-- ---------------------------------------------------------------------------
-- 1. floor_seatings: keys a merge member points at.
-- ---------------------------------------------------------------------------
-- is_open is the seating's "not left" (paid is still open, ADR 0347 D7: only
-- Leave ends a seating), the same predicate as floor_seatings_one_open_per_table.
-- Stored so a unique key and a foreign key can carry it.
ALTER TABLE public.floor_seatings
  ADD COLUMN is_open boolean GENERATED ALWAYS AS (state <> 'left') STORED;

-- id is the primary key, so neither key can hold a duplicate.
ALTER TABLE public.floor_seatings
  ADD CONSTRAINT floor_seatings_id_table_restaurant_key
  UNIQUE (id, table_id, restaurant_id);
ALTER TABLE public.floor_seatings
  ADD CONSTRAINT floor_seatings_id_table_restaurant_open_key
  UNIQUE (id, table_id, restaurant_id, is_open);

COMMENT ON COLUMN public.floor_seatings.is_open IS
  'state <> ''left'', generated. An active floor_table_merge_members row points at (id, table_id, restaurant_id, true) through floor_table_merge_members_seating_stays_open, so an active merge''s seating cannot leave until the merge is split.';

-- ---------------------------------------------------------------------------
-- 2. floor_table_merges
-- ---------------------------------------------------------------------------
CREATE TABLE public.floor_table_merges (
  id                uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id     uuid        NOT NULL REFERENCES public.restaurants(id) ON DELETE CASCADE,
  created_by        uuid        REFERENCES public.users(user_id) ON DELETE SET NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  split_at          timestamptz,
  -- Null on a split nobody tapped, or after the person's account was deleted.
  split_by          uuid        REFERENCES public.users(user_id) ON DELETE SET NULL,
  -- How the united table is drawn (checker 0014): null until set, cleared when
  -- split (by the trigger below).
  merge_orientation text,
  -- Not split. The members' foreign key carries it ON UPDATE CASCADE (§3).
  active            boolean     GENERATED ALWAYS AS (split_at IS NULL) STORED,
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT floor_table_merges_orientation_known CHECK (
    merge_orientation IS NULL OR merge_orientation IN ('horizontal', 'vertical', 'diagonal')
  ),
  CONSTRAINT floor_table_merges_split_has_no_orientation
    CHECK (split_at IS NULL OR merge_orientation IS NULL),
  CONSTRAINT floor_table_merges_splitter_has_a_time
    CHECK (split_by IS NULL OR split_at IS NOT NULL),
  CONSTRAINT floor_table_merges_split_after_created
    CHECK (split_at IS NULL OR split_at >= created_at),
  CONSTRAINT floor_table_merges_id_restaurant_key UNIQUE (id, restaurant_id),
  CONSTRAINT floor_table_merges_id_restaurant_active_key UNIQUE (id, restaurant_id, active)
);

-- Read paths (plan PR7, PR8, PR13): a house's active merges (checker
-- table_merges_active_idx), and a house's merges by time.
CREATE INDEX floor_table_merges_active_by_house
  ON public.floor_table_merges (restaurant_id) WHERE split_at IS NULL;
CREATE INDEX floor_table_merges_by_house_time
  ON public.floor_table_merges (restaurant_id, created_at);

-- A split is final: re-merging the same tables is a new merge (checker
-- app/merge-actions.ts:486-497 only ever writes split_at where it is null).
-- Splitting clears the orientation (checker 0014's comment, "cleared when
-- split"); the checker's leave path forgot to (app/actions.ts:304-308), so the
-- database does it rather than refuse that split.
CREATE OR REPLACE FUNCTION public.floor_table_merges_split_is_final()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF OLD.split_at IS NOT NULL THEN
    IF NEW.split_at IS DISTINCT FROM OLD.split_at THEN
      RAISE EXCEPTION 'floor_table_merges: merge % was split at %; a split is final, so merge the tables again instead', OLD.id, OLD.split_at
        USING errcode = 'restrict_violation';
    END IF;
  ELSIF NEW.split_at IS NOT NULL THEN
    NEW.merge_orientation := NULL;
  END IF;
  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION public.floor_table_merges_split_is_final() IS
  'Refuses changing or clearing floor_table_merges.split_at once set (restrict_violation): a split is final, and re-merging is a new merge. Clears merge_orientation as a merge is split. ADR 0345; checker 0006 and 0014.';

CREATE TRIGGER floor_table_merges_split_final
  BEFORE UPDATE OF split_at ON public.floor_table_merges
  FOR EACH ROW EXECUTE FUNCTION public.floor_table_merges_split_is_final();

CREATE TRIGGER floor_table_merges_updated_at
  BEFORE UPDATE ON public.floor_table_merges
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

ALTER TABLE public.floor_table_merges ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS floor_table_merges_service_role ON public.floor_table_merges;
CREATE POLICY floor_table_merges_service_role ON public.floor_table_merges
  FOR ALL TO service_role USING (true) WITH CHECK (true);
REVOKE ALL ON public.floor_table_merges FROM public, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.floor_table_merges TO service_role;

COMMENT ON TABLE public.floor_table_merges IS
  'Tables merged into one party (ADR 0345''s reuse map: the checker''s table_merges become a floor table). Active while split_at is null; a split is final and clears merge_orientation (horizontal | vertical | diagonal, checker 0014). Members in floor_table_merge_members, co-caretakers in floor_table_merge_caretakers; the primary caretaker is each member seating''s waiter_id and the tables'' assignments (checker 0016). No database rule checks who may merge or split, so the code that writes these rows must. RLS on, one policy (floor_table_merges_service_role, TO service_role): service_role only.';

-- ---------------------------------------------------------------------------
-- 3. floor_table_merge_members
-- ---------------------------------------------------------------------------
CREATE TABLE public.floor_table_merge_members (
  merge_id      uuid        NOT NULL,
  restaurant_id uuid        NOT NULL,
  table_id      uuid        NOT NULL,
  seating_id    uuid        NOT NULL,
  -- The table was empty at merge time and got a seating that inherited the
  -- seated party's clock (checker 0003:26-29, D-04). On a split the code that
  -- splits must leave these seatings, so the table returns to empty; the
  -- others stay seated (checker app/merge-actions.ts:475-528). No such code
  -- exists yet (OWED TO THE PLAN, item 3, in the header).
  joined_empty  boolean     NOT NULL DEFAULT false,
  -- In the merge now. Not set by hand: it must equal the merge's active, so a
  -- split flips it through the foreign key below (checker 0004, 0006).
  active        boolean     NOT NULL DEFAULT true,
  -- true while active, null after, so the seating_stays_open key below binds
  -- an active member only (a null column skips a MATCH SIMPLE foreign key).
  seating_held  boolean     GENERATED ALWAYS AS (CASE WHEN active THEN true END) STORED,
  created_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT floor_table_merge_members_pkey PRIMARY KEY (merge_id, table_id),
  -- Same house as the merge, and active exactly when the merge is: setting
  -- split_at recomputes floor_table_merges.active, and this key cascades it.
  CONSTRAINT floor_table_merge_members_merge_same_house_and_state
    FOREIGN KEY (merge_id, restaurant_id, active)
    REFERENCES public.floor_table_merges (id, restaurant_id, active)
    ON UPDATE CASCADE ON DELETE CASCADE,
  -- The seating is this table's, in this house, for every member, history
  -- included (the seating's own key puts the table in the house, PR3). A
  -- seating in a merge cannot move to another table. Deleting a seating takes
  -- its memberships with it: PR3 cascades a house's seatings when the house is
  -- deleted, and a NO ACTION key here would refuse that delete.
  CONSTRAINT floor_table_merge_members_seating_is_the_tables
    FOREIGN KEY (seating_id, table_id, restaurant_id)
    REFERENCES public.floor_seatings (id, table_id, restaurant_id) ON DELETE CASCADE,
  -- An active member's seating is open: one cannot join a merge after it left,
  -- and cannot leave while the merge stands. The code that leaves must split
  -- first, then leave (OWED TO THE PLAN, item 2, in the header). Paid is
  -- open, so a merged party can be marked Paid.
  -- CASCADE on delete as the key above: both name the seating, and the order
  -- the two fire in is not one to depend on.
  CONSTRAINT floor_table_merge_members_seating_stays_open
    FOREIGN KEY (seating_id, table_id, restaurant_id, seating_held)
    REFERENCES public.floor_seatings (id, table_id, restaurant_id, is_open) ON DELETE CASCADE
);

-- A table is in at most one active merge (checker 0004).
CREATE UNIQUE INDEX floor_table_merge_members_one_active_per_table
  ON public.floor_table_merge_members (table_id) WHERE active;

-- The seating keys' referencing side (a seating leaving or deleted looks its
-- members up), and a table's merge history (plan PR13).
CREATE INDEX floor_table_merge_members_by_seating
  ON public.floor_table_merge_members (seating_id);
CREATE INDEX floor_table_merge_members_by_table
  ON public.floor_table_merge_members (restaurant_id, table_id);

ALTER TABLE public.floor_table_merge_members ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS floor_table_merge_members_service_role ON public.floor_table_merge_members;
CREATE POLICY floor_table_merge_members_service_role ON public.floor_table_merge_members
  FOR ALL TO service_role USING (true) WITH CHECK (true);
REVOKE ALL ON public.floor_table_merge_members FROM public, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.floor_table_merge_members TO service_role;

COMMENT ON TABLE public.floor_table_merge_members IS
  'A table in a merge, with its own seating (checker 0003: each table keeps its seating, so PR3''s one open seating per table holds through a merge). active equals the merge''s, cascaded on split (checker 0006''s trigger, as a foreign key); a table is in one active merge at most (checker 0004). An active member''s seating is open: it may be marked Paid, and it cannot leave until its merge is split. joined_empty marks a seating made at merge time; no database rule leaves it on split, so the code that splits must. RLS on, one policy (floor_table_merge_members_service_role, TO service_role, USING (true)): service_role only, and no policy reads the members table, so 0015''s policy recursion has nothing to recurse in.';

-- ---------------------------------------------------------------------------
-- 4. floor_table_merge_caretakers (checker 0016, relational)
-- ---------------------------------------------------------------------------
-- The checker kept these as table_merges.meta.additional_waiter_ids, a jsonb
-- array (0016:5-9). Ids in jsonb escape the actor rule above: deleting an
-- account would leave its id behind (ADR 0242:18). A row per person, deleted
-- with the account, keeps the rule.
--
-- Owed, not done here: no rule in this file checks that user_id belongs to
-- the house (OWED TO THE PLAN, item 1, in the header), and removing the
-- person from the house leaves the row on an active merge (item 4).
CREATE TABLE public.floor_table_merge_caretakers (
  merge_id      uuid        NOT NULL,
  restaurant_id uuid        NOT NULL,
  user_id       uuid        NOT NULL,
  added_by      uuid        REFERENCES public.users(user_id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT floor_table_merge_caretakers_pkey PRIMARY KEY (merge_id, user_id),
  CONSTRAINT floor_table_merge_caretakers_merge_same_house
    FOREIGN KEY (merge_id, restaurant_id)
    REFERENCES public.floor_table_merges (id, restaurant_id) ON DELETE CASCADE,
  -- The row is the person; it goes with the account.
  CONSTRAINT floor_table_merge_caretakers_user_id_fkey
    FOREIGN KEY (user_id) REFERENCES public.users(user_id) ON DELETE CASCADE
);

CREATE INDEX floor_table_merge_caretakers_by_user
  ON public.floor_table_merge_caretakers (user_id);

ALTER TABLE public.floor_table_merge_caretakers ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS floor_table_merge_caretakers_service_role ON public.floor_table_merge_caretakers;
CREATE POLICY floor_table_merge_caretakers_service_role ON public.floor_table_merge_caretakers
  FOR ALL TO service_role USING (true) WITH CHECK (true);
REVOKE ALL ON public.floor_table_merge_caretakers FROM public, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.floor_table_merge_caretakers TO service_role;

COMMENT ON TABLE public.floor_table_merge_caretakers IS
  'Co-caretakers of a merged party, besides the primary on the member seatings and assignments (checker 0016''s meta.additional_waiter_ids, a row per person so an account deletion removes the person, ADR 0242:18). RLS on, one policy (floor_table_merge_caretakers_service_role, TO service_role): service_role only.';

COMMENT ON COLUMN public.floor_table_merge_caretakers.user_id IS
  'A co-caretaker of the merge. The foreign key proves only that the person exists, not that they belong to this house; no database rule checks membership, so the code that writes this column must. The row is deleted with the person''s account (ADR 0242:18); no database rule deletes it when the person is removed from the house.';

-- ---------------------------------------------------------------------------
-- 5. Self-check: the end state this migration promises.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['floor_table_merges', 'floor_table_merge_members', 'floor_table_merge_caretakers']
  LOOP
    IF NOT (SELECT c.relrowsecurity FROM pg_class c
             WHERE c.oid = ('public.' || t)::regclass) THEN
      RAISE EXCEPTION '% has row level security off', t;
    END IF;
    IF has_table_privilege('anon', 'public.' || t, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
       OR has_table_privilege('authenticated', 'public.' || t, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER') THEN
      RAISE EXCEPTION '% grants a privilege to anon or authenticated', t;
    END IF;
    -- Exactly one policy: <t>_service_role, FOR ALL TO service_role, USING
    -- (true) WITH CHECK (true). A constant reads no relation, so it cannot
    -- recurse (checker 0015).
    IF (SELECT count(*) FROM pg_policy p WHERE p.polrelid = ('public.' || t)::regclass) <> 1 THEN
      RAISE EXCEPTION '% must carry exactly one RLS policy, %_service_role', t, t;
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM pg_policy p
       WHERE p.polrelid = ('public.' || t)::regclass
         AND p.polname = t || '_service_role'
         AND p.polcmd = '*' AND p.polpermissive
         AND p.polroles = ARRAY['service_role'::regrole::oid]
         AND pg_get_expr(p.polqual, p.polrelid) = 'true'
         AND pg_get_expr(p.polwithcheck, p.polrelid) = 'true'
    ) THEN
      RAISE EXCEPTION '% has no %_service_role policy FOR ALL TO service_role USING (true) WITH CHECK (true)', t, t;
    END IF;
    IF EXISTS (
      SELECT 1 FROM pg_policy p
       WHERE p.polrelid = ('public.' || t)::regclass
         AND (0::oid = ANY (p.polroles)
              OR 'anon'::regrole::oid = ANY (p.polroles)
              OR 'authenticated'::regrole::oid = ANY (p.polroles))
    ) THEN
      RAISE EXCEPTION 'a policy on % names anon, authenticated or public', t;
    END IF;
  END LOOP;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint c
     WHERE c.conrelid = 'public.floor_table_merge_members'::regclass
       AND c.conname = 'floor_table_merge_members_merge_same_house_and_state'
       AND c.contype = 'f' AND c.confupdtype = 'c' AND c.confdeltype = 'c'
       AND c.confrelid = 'public.floor_table_merges'::regclass
  ) THEN
    RAISE EXCEPTION 'floor_table_merge_members does not cascade its merge''s active (split deactivates nothing)';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint c
     WHERE c.conrelid = 'public.floor_table_merge_members'::regclass
       AND c.conname = 'floor_table_merge_members_seating_stays_open'
       AND c.contype = 'f' AND c.confrelid = 'public.floor_seatings'::regclass
  ) THEN
    RAISE EXCEPTION 'floor_table_merge_members has no seating_stays_open key';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
     WHERE tgrelid = 'public.floor_table_merges'::regclass
       AND tgname = 'floor_table_merges_split_final'
       AND NOT tgisinternal AND tgenabled = 'O'
  ) THEN
    RAISE EXCEPTION 'floor_table_merges has no enabled split-is-final trigger';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_index i
     WHERE i.indexrelid = 'public.floor_table_merge_members_one_active_per_table'::regclass
       AND i.indisunique AND i.indpred IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'floor_table_merge_members_one_active_per_table is not a partial unique index';
  END IF;
END
$$;
