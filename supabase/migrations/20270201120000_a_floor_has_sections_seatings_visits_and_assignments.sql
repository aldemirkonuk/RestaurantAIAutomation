-- A floor has sections, seatings, visits and assignments.
--
-- PR3 of the Floor Checker port into Mudavym (ADR 0345; the plan is
-- .planning/08-softwares/floor-checker.md §2 PR3). Six new tables, every row
-- scoped to a house (restaurant_id), none readable or writable by a client key:
--
--   floor_sections           the founder's "Separate floor sections" (0345:94)
--   floor_table_sections     which section a table sits in (the floor owns it;
--                            restaurant_tables.zone is not reused)
--   floor_seatings           a party at a table: seated | paid | left (0345 pick 1)
--   floor_visits             a waiter's visit to a seating; append-only, soft delete
--   floor_table_assignments  who has a table, from when until when, and the
--                            on-break cover (0345 pick 3)
--   floor_settings           a house's warn and late minutes, and setup_complete
--
-- Additive only: the one change to an existing object is a new unique index on
-- restaurant_tables (id, restaurant_id), which cannot hold a duplicate because
-- id is already the primary key. Migrations auto-apply to production on merge.
--
-- The version is provisional: it is renumbered past main's newest at merge.
-- Cite this file by its slug.
--
-- Rules every table here follows (plan §2):
--   * restaurant_id NOT NULL, FK to restaurants.
--   * A table reference is (table_id, restaurant_id) -> restaurant_tables
--     (id, restaurant_id): a row in one house naming another house's table is
--     refused by the database, the shape of
--     20261115000000_a_price_names_its_paper_and_its_messenger.sql:107-115.
--   * Actor FKs go to public.users(user_id), never auth.users: the two share no
--     ids in this deployment and the JWT carries public.users.user_id
--     (CLAUDE.md; ADR 0026). They are ON DELETE SET NULL, so deleting an account
--     keeps the floor's history with the person's id gone (ADR 0242:18, the
--     "Delete account" row), as AuthService.deleteAccount deletes public.users.
--   * RLS on, a service_role-only policy, REVOKE ALL from public, anon and
--     authenticated, explicit grants to service_role
--     (20261125100000_user_passkeys.sql:56-61).
--   * A person FK proves the person exists, not that they belong to the house.
--     The subject columns (floor_seatings.waiter_id,
--     floor_table_assignments.user_id) are checked for house membership by the
--     gateway at write time, which the plan's PR7 and PR8 endpoints owe, each
--     with a test (as 20261201110200's member_id is, by
--     assertMemberInRestaurant). The audit-actor columns (*_by) name whoever
--     tapped, and need no such check.
--
-- WHAT STILL DELETES A HOUSE, AND WHAT THIS FILE CHANGES ABOUT IT (the door
-- record's analysis, 20261201120000_the_door_record_is_append_only.sql:45-52)
--   * floor_sections, floor_table_sections, floor_seatings,
--     floor_table_assignments and floor_settings cascade from restaurants. A
--     house with these rows and no visit deletes in one statement: the floor
--     rows go with it, and restaurant_tables, which has no FK to restaurants,
--     is not touched.
--   * floor_visits RESTRICTs its house and its seating, and its trigger refuses
--     every DELETE (section 5). A house with even one visit cannot be
--     hard-deleted by anyone; removing it is a soft delete
--     (restaurants.deleted_at), as for the door record.
--   * floor_seatings and floor_table_assignments name their table with NO
--     ACTION: deleting a table that has floor rows is refused (23503).
--     scripts/synth/teardown.py DELETE_ORDER deletes restaurant_tables before
--     restaurants, so it fails on a sim house with floor rows.
--   * Who deletes a house today: the auth.service.ts createHouse /
--     registerRestaurant rollbacks and the organizations.service.ts
--     createLocation rollback (a house created moments earlier, with no floor
--     rows), and teardown.py (sim houses, which hold no floor rows until the
--     plan's PR15 runs a sim service). No product route deletes a house.
--   * Owed by PR15, the first step that writes floor rows to a sim house: put
--     the floor tables in teardown.py DELETE_ORDER and write_set.py ahead of
--     restaurant_tables, and decide how a sim house with visits is removed
--     (soft delete, or never).

-- ---------------------------------------------------------------------------
-- 1. A table key that carries its house.
-- ---------------------------------------------------------------------------
CREATE UNIQUE INDEX IF NOT EXISTS restaurant_tables_id_restaurant_key
  ON public.restaurant_tables (id, restaurant_id);

-- ---------------------------------------------------------------------------
-- 2. floor_sections
-- ---------------------------------------------------------------------------
CREATE TABLE public.floor_sections (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id uuid        NOT NULL REFERENCES public.restaurants(id) ON DELETE CASCADE,
  -- The checker refuses a name its JS .trim() empties (app/floor-actions.ts:98-99,
  -- :133), so a name made only of the characters String.prototype.trim strips
  -- (ECMAScript WhiteSpace and LineTerminator: tab, LF, VT, FF, CR, space,
  -- U+00A0, U+1680, U+2000-U+200A, U+2028, U+2029, U+202F, U+205F, U+3000,
  -- U+FEFF) is refused here. btrim() would strip spaces only. The checker has
  -- no uniqueness rule, so neither does this table.
  name          text        NOT NULL CONSTRAINT floor_sections_name_not_blank
    CHECK (name !~ '^[\t\n\v\f\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]*$'),
  sort          integer     NOT NULL DEFAULT 0,
  created_by    uuid        REFERENCES public.users(user_id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT floor_sections_id_restaurant_key UNIQUE (id, restaurant_id)
);

CREATE INDEX floor_sections_by_house ON public.floor_sections (restaurant_id, sort);

CREATE TRIGGER floor_sections_updated_at
  BEFORE UPDATE ON public.floor_sections
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

ALTER TABLE public.floor_sections ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS floor_sections_service_role ON public.floor_sections;
CREATE POLICY floor_sections_service_role ON public.floor_sections
  FOR ALL TO service_role USING (true) WITH CHECK (true);
REVOKE ALL ON public.floor_sections FROM public, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.floor_sections TO service_role;

COMMENT ON TABLE public.floor_sections IS
  'A house''s floor sections. ADR 0345 (founder: "Separate floor sections (Recommended)", 0345:94): a new table, not house_areas. Deleting one leaves its tables placed with no section (ADR 0347:181), through floor_table_sections ON DELETE CASCADE.';

-- ---------------------------------------------------------------------------
-- 3. floor_table_sections: a table sits in at most one section.
-- ---------------------------------------------------------------------------
CREATE TABLE public.floor_table_sections (
  table_id      uuid        PRIMARY KEY,
  restaurant_id uuid        NOT NULL REFERENCES public.restaurants(id) ON DELETE CASCADE,
  section_id    uuid        NOT NULL,
  set_by        uuid        REFERENCES public.users(user_id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT floor_table_sections_table_same_house
    FOREIGN KEY (table_id, restaurant_id)
    REFERENCES public.restaurant_tables (id, restaurant_id) ON DELETE CASCADE,
  -- Deleting a section deletes its links, not its tables: the table stays,
  -- with no section (ADR 0347:181; checker 0001_init.sql:57 "on delete set null").
  CONSTRAINT floor_table_sections_section_same_house
    FOREIGN KEY (section_id, restaurant_id)
    REFERENCES public.floor_sections (id, restaurant_id) ON DELETE CASCADE
);

CREATE INDEX floor_table_sections_by_section
  ON public.floor_table_sections (restaurant_id, section_id);

CREATE TRIGGER floor_table_sections_updated_at
  BEFORE UPDATE ON public.floor_table_sections
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

ALTER TABLE public.floor_table_sections ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS floor_table_sections_service_role ON public.floor_table_sections;
CREATE POLICY floor_table_sections_service_role ON public.floor_table_sections
  FOR ALL TO service_role USING (true) WITH CHECK (true);
REVOKE ALL ON public.floor_table_sections FROM public, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.floor_table_sections TO service_role;

COMMENT ON TABLE public.floor_table_sections IS
  'Which floor section a table sits in; no row means no section. ADR 0345 (0345:94, floor_sections): the floor owns the link, and restaurant_tables.zone is not reused (plan PR3, executor''s choice). Hidden tables may keep a link (ADR 0347 D8 keeps them off per-table figures, not off the floor''s data).';

-- ---------------------------------------------------------------------------
-- 4. floor_seatings: a party at a table.
-- ---------------------------------------------------------------------------
-- seated -> paid -> left, or seated -> left. Paid is pick 1 (0345:105): the
-- table stops nagging and the seating stays open; only Leave ends it (ADR 0347
-- D7, "never auto-leave"). An undo of Paid returns the seating to seated,
-- clears paid_at and paid_by, and records who undid it and when; the late
-- clock restarts from paid_undone_at (ADR 0347 D7, "The undo").
CREATE TABLE public.floor_seatings (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id   uuid        NOT NULL REFERENCES public.restaurants(id) ON DELETE CASCADE,
  table_id        uuid        NOT NULL,
  state           text        NOT NULL DEFAULT 'seated',
  -- Optional: the checker defaulted it to 2 (0001_init.sql), which is a guess;
  -- unknown is null (the same rule as restaurant_tables.seats, ADR 0347 D4).
  party_size      integer,
  -- The table's waiter at seat time: the greeting gap is credited to them
  -- (ADR 0346 D4c), whoever tapped seat.
  waiter_id       uuid        REFERENCES public.users(user_id) ON DELETE SET NULL,
  seated_by       uuid        REFERENCES public.users(user_id) ON DELETE SET NULL,
  seated_at       timestamptz NOT NULL DEFAULT now(),
  paid_at         timestamptz,
  -- Null on a Paid the till marked (ADR 0347 D7): no person tapped it.
  paid_by         uuid        REFERENCES public.users(user_id) ON DELETE SET NULL,
  paid_undone_at  timestamptz,
  paid_undone_by  uuid        REFERENCES public.users(user_id) ON DELETE SET NULL,
  left_at         timestamptz,
  left_by         uuid        REFERENCES public.users(user_id) ON DELETE SET NULL,
  -- The short-seating confirm's answer (plan floor-checker.md:112): Leave on a
  -- seating under 12 minutes old with fewer than 2 check-ins asks stayed |
  -- quick_leave (checker lib/visit-leave.ts:1-7). The checker keeps it as
  -- seatings.meta.visit_kind (0012_seating_meta.sql; app/actions.ts:253) and
  -- its logs label, tint and filter by it. Null when the confirm was not asked.
  leave_kind      text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT floor_seatings_table_same_house
    FOREIGN KEY (table_id, restaurant_id)
    REFERENCES public.restaurant_tables (id, restaurant_id),
  CONSTRAINT floor_seatings_state_known
    CHECK (state IN ('seated', 'paid', 'left')),
  -- Timestamps follow state.
  CONSTRAINT floor_seatings_state_follows_timestamps CHECK (
       (state = 'seated' AND paid_at IS NULL     AND left_at IS NULL)
    OR (state = 'paid'   AND paid_at IS NOT NULL AND left_at IS NULL)
    OR (state = 'left'   AND left_at IS NOT NULL)
  ),
  -- Nothing happens to a seating before it was seated; nobody leaves before
  -- paying. Matches ADR 0347 D7 condition 6 (closed_at at or after seated_at).
  CONSTRAINT floor_seatings_timestamps_in_order CHECK (
        (paid_at IS NULL OR paid_at >= seated_at)
    AND (left_at IS NULL OR left_at >= seated_at)
    AND (left_at IS NULL OR paid_at IS NULL OR left_at >= paid_at)
    AND (paid_undone_at IS NULL OR paid_undone_at >= seated_at)
  ),
  -- Who implies when. (When does not imply who: the till marks Paid, and an
  -- account deletion nulls the person.)
  CONSTRAINT floor_seatings_actor_has_a_time CHECK (
        (paid_by IS NULL OR paid_at IS NOT NULL)
    AND (paid_undone_by IS NULL OR paid_undone_at IS NOT NULL)
    AND (left_by IS NULL OR left_at IS NOT NULL)
  ),
  CONSTRAINT floor_seatings_party_size_positive
    CHECK (party_size IS NULL OR party_size > 0),
  -- Only a seating that has left carries the answer, and only the two words.
  CONSTRAINT floor_seatings_leave_kind_known CHECK (
    leave_kind IS NULL OR (state = 'left' AND leave_kind IN ('stayed', 'quick_leave'))
  ),
  CONSTRAINT floor_seatings_id_restaurant_key UNIQUE (id, restaurant_id)
);

-- At most one open (not left) seating per table. A merge keeps one seating per
-- member table (checker 0003/0004, plan PR4), so this holds through merges.
CREATE UNIQUE INDEX floor_seatings_one_open_per_table
  ON public.floor_seatings (table_id) WHERE state <> 'left';

-- Read paths (plan PR7, PR13): the open floor of a house; a waiter's seatings
-- for a night; a table's timeline (also serves the table FK); a house's night.
CREATE INDEX floor_seatings_open_by_house
  ON public.floor_seatings (restaurant_id) WHERE state <> 'left';
CREATE INDEX floor_seatings_by_waiter_time
  ON public.floor_seatings (restaurant_id, waiter_id, seated_at);
CREATE INDEX floor_seatings_by_table_time
  ON public.floor_seatings (restaurant_id, table_id, seated_at);
CREATE INDEX floor_seatings_by_house_time
  ON public.floor_seatings (restaurant_id, seated_at);

CREATE TRIGGER floor_seatings_updated_at
  BEFORE UPDATE ON public.floor_seatings
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

ALTER TABLE public.floor_seatings ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS floor_seatings_service_role ON public.floor_seatings;
CREATE POLICY floor_seatings_service_role ON public.floor_seatings
  FOR ALL TO service_role USING (true) WITH CHECK (true);
REVOKE ALL ON public.floor_seatings FROM public, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.floor_seatings TO service_role;

COMMENT ON TABLE public.floor_seatings IS
  'A party at a table: seated | paid | left. ADR 0345 pick 1 (Paid tap, 0345:105) adds paid to the checker''s seated | left; ADR 0347 D7 (a closed check marks Paid, never auto-leave; the undo records who and when, and the late clock restarts from it); ADR 0346 D4c (waiter_id is the caretaker at seat time). At most one open seating per table. A hidden table keeps its past seatings (ADR 0347 D8, F4). The (seating, check) memory that ADR 0347 D7 condition 7 needs is not in this table: it lives in PR12a''s own migration.';

COMMENT ON COLUMN public.floor_seatings.waiter_id IS
  'The table''s waiter at seat time (ADR 0346 D4c), credited with the greeting gap. The foreign key proves only that the person exists, not that they belong to this house: house membership is checked by the gateway at write time, not by this column. Null after the person''s account is deleted (ADR 0242:18).';

COMMENT ON COLUMN public.floor_seatings.leave_kind IS
  'The short-seating confirm''s answer, stayed | quick_leave (plan floor-checker.md:112; checker seatings.meta.visit_kind). Null when the confirm was not asked; only a left seating has one.';

-- ---------------------------------------------------------------------------
-- 5. floor_visits: append-only, with a soft delete.
-- ---------------------------------------------------------------------------
CREATE TABLE public.floor_visits (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id uuid        NOT NULL,
  seating_id    uuid        NOT NULL,
  -- Required when the visit is written (trigger below); null only after the
  -- person's account was deleted.
  visited_by    uuid,
  visited_at    timestamptz NOT NULL DEFAULT now(),
  created_at    timestamptz NOT NULL DEFAULT now(),
  deleted_at    timestamptz,
  deleted_by    uuid,
  -- RESTRICT, as the door record's (20261201120000_the_door_record_is_append_only.sql):
  -- a house or seating with visits cannot be hard-deleted from under them.
  CONSTRAINT floor_visits_restaurant_id_fkey
    FOREIGN KEY (restaurant_id) REFERENCES public.restaurants(id) ON DELETE RESTRICT,
  CONSTRAINT floor_visits_seating_same_house
    FOREIGN KEY (seating_id, restaurant_id)
    REFERENCES public.floor_seatings (id, restaurant_id) ON DELETE RESTRICT,
  CONSTRAINT floor_visits_visited_by_fkey
    FOREIGN KEY (visited_by) REFERENCES public.users(user_id) ON DELETE SET NULL,
  CONSTRAINT floor_visits_deleted_by_fkey
    FOREIGN KEY (deleted_by) REFERENCES public.users(user_id) ON DELETE SET NULL,
  CONSTRAINT floor_visits_deleter_has_a_time
    CHECK (deleted_by IS NULL OR deleted_at IS NOT NULL)
);

-- Visits per seating by time (plan PR7, PR13); also serves the seating FK.
CREATE INDEX floor_visits_by_seating_time
  ON public.floor_visits (restaurant_id, seating_id, visited_at);

CREATE OR REPLACE FUNCTION public.floor_visits_are_append_only()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF tg_op = 'INSERT' THEN
    IF NEW.visited_by IS NULL THEN
      RAISE EXCEPTION 'floor_visits: a visit names who made it (visited_by is null)'
        USING errcode = 'not_null_violation';
    END IF;
    IF NEW.deleted_at IS NOT NULL OR NEW.deleted_by IS NOT NULL THEN
      RAISE EXCEPTION 'floor_visits: a visit is written live and soft-deleted afterwards, not written deleted'
        USING errcode = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;

  IF tg_op = 'UPDATE' THEN
    -- (a) The soft delete: once, naming who and when, nothing else changed.
    --     Compared as whole rows minus the two columns, so a column added
    --     later is covered without editing this function.
    IF OLD.deleted_at IS NULL
       AND NEW.deleted_at IS NOT NULL
       AND NEW.deleted_by IS NOT NULL
       AND (to_jsonb(NEW) - 'deleted_at' - 'deleted_by')
         = (to_jsonb(OLD) - 'deleted_at' - 'deleted_by')
    THEN
      RETURN NEW;
    END IF;
    -- (b) An account deletion: the ON DELETE SET NULL of visited_by or
    --     deleted_by (ADR 0242:18). Only from inside another trigger, which is
    --     where the referential action runs; a direct UPDATE has depth 1.
    IF pg_trigger_depth() > 1
       AND (NEW.visited_by IS NULL OR NEW.visited_by = OLD.visited_by)
       AND (NEW.deleted_by IS NULL OR NEW.deleted_by = OLD.deleted_by)
       AND (to_jsonb(NEW) - 'visited_by' - 'deleted_by')
         = (to_jsonb(OLD) - 'visited_by' - 'deleted_by')
    THEN
      RETURN NEW;
    END IF;
  END IF;

  RAISE EXCEPTION
    'floor_visits is append-only (ADR 0345): % refused. A visit is a record of what happened; soft-delete it (deleted_at, deleted_by) instead of changing or removing it.',
    tg_op
    USING errcode = 'restrict_violation';
END;
$$;

COMMENT ON FUNCTION public.floor_visits_are_append_only() IS
  'Keeps floor_visits append-only: an INSERT must name visited_by; an UPDATE may only soft-delete (deleted_at and deleted_by, once) or, from a referential action, null an account-deleted person; DELETE and TRUNCATE are refused (restrict_violation). ADR 0345.';

CREATE TRIGGER floor_visits_append_only
  BEFORE INSERT OR UPDATE OR DELETE ON public.floor_visits
  FOR EACH ROW EXECUTE FUNCTION public.floor_visits_are_append_only();
CREATE TRIGGER floor_visits_no_truncate
  BEFORE TRUNCATE ON public.floor_visits
  FOR EACH STATEMENT EXECUTE FUNCTION public.floor_visits_are_append_only();

ALTER TABLE public.floor_visits ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS floor_visits_service_role ON public.floor_visits;
CREATE POLICY floor_visits_service_role ON public.floor_visits
  FOR ALL TO service_role USING (true) WITH CHECK (true);
-- No DELETE or TRUNCATE for anyone; the trigger refuses them even to the owner.
REVOKE ALL ON public.floor_visits FROM public, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE ON public.floor_visits TO service_role;

COMMENT ON TABLE public.floor_visits IS
  'A waiter''s visit to a seating. Replaces the checker''s events table for floor taps (ADR 0345: "Floor taps are written to the floor''s own event table", 0345:179; plan §1a). Append-only by trigger, with a soft delete naming who and when (checker 0017). A house or seating with visits cannot be hard-deleted (ON DELETE RESTRICT, as the door record, ADR 0227).';

-- ---------------------------------------------------------------------------
-- 6. floor_table_assignments: who has a table, and the on-break cover.
-- ---------------------------------------------------------------------------
-- A 'primary' row is a waiter's assignment to a table over [valid_from,
-- valid_until); an open one has valid_until null. A 'cover' row is pick 3's
-- on-break handoff (0345:107): who covers, from and until, pointing at the
-- primary it covers. A cover is its own row rather than columns on the primary
-- so a night with two breaks keeps both, which attribution reads (ADR 0346).
CREATE TABLE public.floor_table_assignments (
  id                   uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id        uuid        NOT NULL REFERENCES public.restaurants(id) ON DELETE CASCADE,
  table_id             uuid        NOT NULL,
  -- Required when the row is written, and never nulled by a direct UPDATE
  -- (trigger floor_table_assignments_names_a_person below); null only after
  -- the person's account was deleted (ADR 0242:18).
  --
  -- Owed, not done here: an account deletion nulls user_id and leaves an open
  -- row (valid_until null) holding the table for nobody, and a roster removal
  -- leaves the row as it was. Ending a leaver's open rows on the removal path
  -- (removeMember, deleteAccount) belongs to the plan's PR7, which owns the
  -- assignment endpoints; the plan does not say so yet.
  user_id              uuid        REFERENCES public.users(user_id) ON DELETE SET NULL,
  kind                 text        NOT NULL DEFAULT 'primary',
  covers_assignment_id uuid,
  valid_from           timestamptz NOT NULL DEFAULT now(),
  valid_until          timestamptz,
  assigned_by          uuid        REFERENCES public.users(user_id) ON DELETE SET NULL,
  ended_by             uuid        REFERENCES public.users(user_id) ON DELETE SET NULL,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT floor_table_assignments_table_same_house
    FOREIGN KEY (table_id, restaurant_id)
    REFERENCES public.restaurant_tables (id, restaurant_id),
  CONSTRAINT floor_table_assignments_kind_known
    CHECK (kind IN ('primary', 'cover')),
  CONSTRAINT floor_table_assignments_cover_names_what_it_covers
    CHECK ((kind = 'cover') = (covers_assignment_id IS NOT NULL)),
  CONSTRAINT floor_table_assignments_cover_not_itself
    CHECK (covers_assignment_id IS DISTINCT FROM id),
  CONSTRAINT floor_table_assignments_interval_forward
    CHECK (valid_until IS NULL OR valid_until > valid_from),
  CONSTRAINT floor_table_assignments_ender_has_a_time
    CHECK (ended_by IS NULL OR valid_until IS NOT NULL),
  CONSTRAINT floor_table_assignments_id_table_restaurant_key
    UNIQUE (id, table_id, restaurant_id)
);

-- A cover covers an assignment on the same table in the same house.
ALTER TABLE public.floor_table_assignments
  ADD CONSTRAINT floor_table_assignments_cover_same_table
  FOREIGN KEY (covers_assignment_id, table_id, restaurant_id)
  REFERENCES public.floor_table_assignments (id, table_id, restaurant_id);

-- Read paths (plan PR8, PR13): a table's assignments by time (also the overlap
-- guard and the table FK); a waiter's assignments for a night; the house's open
-- assignments; the covers of an assignment (also the self FK).
CREATE INDEX floor_table_assignments_by_table_time
  ON public.floor_table_assignments (restaurant_id, table_id, valid_from);
CREATE INDEX floor_table_assignments_by_user_time
  ON public.floor_table_assignments (restaurant_id, user_id, valid_from);
CREATE INDEX floor_table_assignments_open_by_house
  ON public.floor_table_assignments (restaurant_id) WHERE valid_until IS NULL;
CREATE INDEX floor_table_assignments_by_covered
  ON public.floor_table_assignments (covers_assignment_id)
  WHERE covers_assignment_id IS NOT NULL;

-- The shape of a table's assignments, kept by the trigger below:
--   * no two primaries of one table overlap in time;
--   * a cover sits inside the primary it covers: [valid_from, valid_until)
--     within the primary's, an open end (null) being open. So a cover never
--     outlives its primary or starts before it, and since primaries do not
--     overlap, at most one cover is live on a table at any instant;
--   * no two covers of one primary overlap;
--   * a cover covers a primary, never a cover, and never itself (CHECK above);
--   * a row's kind and what it covers are fixed once written (refused on
--     UPDATE, not re-checked: a primary turned cover would leave its own covers
--     covering a cover, and a cover moved to another primary is a different
--     handoff). A wrong row is ended or deleted and written again;
--   * changing a primary's valid_from or valid_until so that one of its covers
--     falls outside it is refused, not closed for the caller: ending a primary
--     during a break means ending the cover first, in its own statement.
-- A trigger, not an EXCLUDE constraint: an exclusion on (table_id WITH =,
-- tstzrange WITH &&) needs btree_gist, which no migration in this corpus
-- creates, and containment across rows is not an exclusion.
CREATE OR REPLACE FUNCTION public.floor_table_assignments_do_not_overlap()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_clash uuid;
  v_covered public.floor_table_assignments;
BEGIN
  -- One writer per table at a time, so two concurrent writes cannot each see
  -- no clash. A cover and its primary share a table (the cover_same_table
  -- foreign key), so this also serialises a cover against its primary. Held
  -- to the end of the transaction. This assumes READ COMMITTED (the
  -- gateway's): under REPEATABLE READ a second writer's snapshot predates the
  -- first's commit and the checks below would not see it.
  PERFORM pg_advisory_xact_lock(
    hashtextextended('floor_table_assignments:' || NEW.table_id::text, 0));

  IF tg_op = 'UPDATE' THEN
    IF NEW.kind IS DISTINCT FROM OLD.kind
       OR NEW.covers_assignment_id IS DISTINCT FROM OLD.covers_assignment_id THEN
      RAISE EXCEPTION 'floor_table_assignments: an assignment''s kind and what it covers are fixed once written (%); end it and write a new one', OLD.id
        USING errcode = 'check_violation', constraint = 'floor_table_assignments_kind_and_target_fixed';
    END IF;
  END IF;

  -- A backwards interval is floor_table_assignments_interval_forward's to
  -- refuse; building a range from it here would raise a less useful error.
  IF NEW.valid_until IS NOT NULL AND NEW.valid_until <= NEW.valid_from THEN
    RETURN NEW;
  END IF;

  IF NEW.kind = 'primary' THEN
    SELECT a.id INTO v_clash
      FROM public.floor_table_assignments a
     WHERE a.restaurant_id = NEW.restaurant_id
       AND a.table_id = NEW.table_id
       AND a.kind = 'primary'
       AND a.id <> NEW.id
       AND tstzrange(a.valid_from, a.valid_until, '[)')
        && tstzrange(NEW.valid_from, NEW.valid_until, '[)')
     LIMIT 1;
    IF v_clash IS NOT NULL THEN
      RAISE EXCEPTION 'floor_table_assignments: table % already has a primary assignment (%) over that time', NEW.table_id, v_clash
        USING errcode = 'exclusion_violation', constraint = 'floor_table_assignments_one_primary_at_a_time';
    END IF;
    -- A new primary has no covers yet (a cover names an existing row).
    IF tg_op = 'UPDATE' THEN
      SELECT c.id INTO v_clash
        FROM public.floor_table_assignments c
       WHERE c.covers_assignment_id = NEW.id
         AND NOT (tstzrange(NEW.valid_from, NEW.valid_until, '[)')
                  @> tstzrange(c.valid_from, c.valid_until, '[)'))
       LIMIT 1;
      IF v_clash IS NOT NULL THEN
        RAISE EXCEPTION 'floor_table_assignments: that time would leave cover % outside assignment %; end or move the cover first', v_clash, NEW.id
          USING errcode = 'check_violation', constraint = 'floor_table_assignments_cover_inside_its_primary';
      END IF;
    END IF;
  ELSIF NEW.kind = 'cover' THEN
    -- A target on another table or in another house, or none at all, is left
    -- to the cover_same_table foreign key, which reports it.
    SELECT * INTO v_covered
      FROM public.floor_table_assignments a
     WHERE a.id = NEW.covers_assignment_id
       AND a.table_id = NEW.table_id
       AND a.restaurant_id = NEW.restaurant_id;
    IF FOUND THEN
      IF v_covered.kind = 'cover' THEN
        RAISE EXCEPTION 'floor_table_assignments: a cover covers a primary assignment, not another cover (%)', NEW.covers_assignment_id
          USING errcode = 'check_violation', constraint = 'floor_table_assignments_cover_covers_a_primary';
      END IF;
      IF NOT (tstzrange(v_covered.valid_from, v_covered.valid_until, '[)')
              @> tstzrange(NEW.valid_from, NEW.valid_until, '[)')) THEN
        RAISE EXCEPTION 'floor_table_assignments: a cover sits inside the assignment it covers (%), and this one does not', NEW.covers_assignment_id
          USING errcode = 'check_violation', constraint = 'floor_table_assignments_cover_inside_its_primary';
      END IF;
    END IF;
    SELECT a.id INTO v_clash
      FROM public.floor_table_assignments a
     WHERE a.restaurant_id = NEW.restaurant_id
       AND a.table_id = NEW.table_id
       AND a.covers_assignment_id = NEW.covers_assignment_id
       AND a.id <> NEW.id
       AND tstzrange(a.valid_from, a.valid_until, '[)')
        && tstzrange(NEW.valid_from, NEW.valid_until, '[)')
     LIMIT 1;
    IF v_clash IS NOT NULL THEN
      RAISE EXCEPTION 'floor_table_assignments: assignment % already has a cover (%) over that time', NEW.covers_assignment_id, v_clash
        USING errcode = 'exclusion_violation', constraint = 'floor_table_assignments_one_cover_at_a_time';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION public.floor_table_assignments_do_not_overlap() IS
  'Keeps a table''s floor_table_assignments in shape: no two primaries of a table overlap, and no two covers of one assignment do (exclusion_violation); a cover covers a primary, not a cover, and sits inside that primary''s [valid_from, valid_until), an open end being open (check_violation); a row''s kind and covers_assignment_id are fixed once written; a primary''s time may not change so that one of its covers falls outside it (refused, not closed). Serialised per table by a transaction advisory lock; assumes READ COMMITTED. ADR 0345 pick 3.';

CREATE TRIGGER floor_table_assignments_no_overlap
  BEFORE INSERT OR UPDATE OF restaurant_id, table_id, kind, covers_assignment_id, valid_from, valid_until
  ON public.floor_table_assignments
  FOR EACH ROW EXECUTE FUNCTION public.floor_table_assignments_do_not_overlap();

-- An assignment names who holds the table, as a visit names who made it
-- (floor_visits_are_append_only). The only way user_id becomes null is an
-- account deletion's ON DELETE SET NULL, which runs inside the
-- referential-action trigger (depth > 1); a direct UPDATE has depth 1.
CREATE OR REPLACE FUNCTION public.floor_table_assignments_name_a_person()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW.user_id IS NULL THEN
    IF tg_op = 'INSERT' THEN
      RAISE EXCEPTION 'floor_table_assignments: an assignment names who holds the table (user_id is null)'
        USING errcode = 'not_null_violation', column = 'user_id';
    END IF;
    IF OLD.user_id IS NOT NULL AND pg_trigger_depth() <= 1 THEN
      RAISE EXCEPTION 'floor_table_assignments: only an account deletion un-names an assignment (user_id set to null directly)'
        USING errcode = 'not_null_violation', column = 'user_id';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION public.floor_table_assignments_name_a_person() IS
  'Refuses a floor_table_assignments row written with no user_id, and a direct UPDATE that nulls it (not_null_violation). An account deletion''s ON DELETE SET NULL, from inside the referential-action trigger, is allowed (ADR 0242:18).';

CREATE TRIGGER floor_table_assignments_names_a_person
  BEFORE INSERT OR UPDATE OF user_id ON public.floor_table_assignments
  FOR EACH ROW EXECUTE FUNCTION public.floor_table_assignments_name_a_person();

COMMENT ON COLUMN public.floor_table_assignments.user_id IS
  'Who holds the table (kind primary) or covers it (kind cover). Required when written; null only after the person''s account is deleted (ADR 0242:18). The foreign key proves only that the person exists, not that they belong to this house: house membership is checked by the gateway at write time, not by this column.';

CREATE TRIGGER floor_table_assignments_updated_at
  BEFORE UPDATE ON public.floor_table_assignments
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

ALTER TABLE public.floor_table_assignments ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS floor_table_assignments_service_role ON public.floor_table_assignments;
CREATE POLICY floor_table_assignments_service_role ON public.floor_table_assignments
  FOR ALL TO service_role USING (true) WITH CHECK (true);
REVOKE ALL ON public.floor_table_assignments FROM public, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.floor_table_assignments TO service_role;

COMMENT ON TABLE public.floor_table_assignments IS
  'Who has a table over [valid_from, valid_until), and the on-break cover (ADR 0345 pick 3, 0345:107: tables pass to the cover and come back, on the floor''s own assignments, writing no /team break, hours or wage). kind = primary | cover; a cover points at the primary it covers and sits inside its time. No two primaries of a table overlap, and no two covers of one primary, by trigger. Attribution reads these intervals (ADR 0346).';

-- ---------------------------------------------------------------------------
-- 7. floor_settings: one row per house.
-- ---------------------------------------------------------------------------
-- Interim warn 6 and late 10: the checker's values (checker
-- supabase/migrations/0001_init.sql:30-31), the executor's call under the
-- founder's 2026-10-31T16:57:09Z delegation, recorded at floor-checker.md:411.
-- A house changes them in its settings. Mudavym has no per-house late
-- threshold to reuse. setup_complete marks a house's set-up step (checker
-- 0009). No row is seeded: a house without one reads these values and is not
-- set up. Bounds are the checker's: each 1..120, warn below late (checker
-- app/sla-actions.ts:18, :34).
CREATE TABLE public.floor_settings (
  restaurant_id  uuid        PRIMARY KEY REFERENCES public.restaurants(id) ON DELETE CASCADE,
  warn_after_min integer     NOT NULL DEFAULT 6,
  late_after_min integer     NOT NULL DEFAULT 10,
  setup_complete boolean     NOT NULL DEFAULT false,
  updated_by     uuid        REFERENCES public.users(user_id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT floor_settings_minutes_in_range CHECK (
        warn_after_min BETWEEN 1 AND 120
    AND late_after_min BETWEEN 1 AND 120
    AND warn_after_min < late_after_min
  )
);

CREATE TRIGGER floor_settings_updated_at
  BEFORE UPDATE ON public.floor_settings
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

ALTER TABLE public.floor_settings ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS floor_settings_service_role ON public.floor_settings;
CREATE POLICY floor_settings_service_role ON public.floor_settings
  FOR ALL TO service_role USING (true) WITH CHECK (true);
REVOKE ALL ON public.floor_settings FROM public, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.floor_settings TO service_role;

COMMENT ON TABLE public.floor_settings IS
  'A house''s floor settings: warn and late minutes and setup_complete (checker 0009). Interim warn 6 and late 10 are the checker''s values (0001_init.sql:30-31), the executor''s call under the founder''s 2026-10-31T16:57:09Z delegation, recorded at floor-checker.md:411; a house changes them in settings. ADR 0345 (the floor is ported); ADR 0346 reads warn_after_min for the score. No row is seeded.';

-- ---------------------------------------------------------------------------
-- 8. Self-check: the end state this migration promises.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['floor_sections', 'floor_table_sections', 'floor_seatings',
                           'floor_visits', 'floor_table_assignments', 'floor_settings']
  LOOP
    IF NOT (SELECT c.relrowsecurity FROM pg_class c
             WHERE c.oid = ('public.' || t)::regclass) THEN
      RAISE EXCEPTION '% has row level security off', t;
    END IF;
    IF has_table_privilege('anon', 'public.' || t, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
       OR has_table_privilege('authenticated', 'public.' || t, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER') THEN
      RAISE EXCEPTION '% grants a privilege to anon or authenticated', t;
    END IF;
  END LOOP;

  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
     WHERE tgrelid = 'public.floor_visits'::regclass
       AND tgname = 'floor_visits_append_only'
       AND NOT tgisinternal AND tgenabled = 'O' AND tgtype = 31
  ) THEN
    RAISE EXCEPTION 'floor_visits has no enabled BEFORE INSERT OR UPDATE OR DELETE row trigger';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
     WHERE tgrelid = 'public.floor_visits'::regclass
       AND tgname = 'floor_visits_no_truncate'
       AND NOT tgisinternal AND tgenabled = 'O' AND tgtype = 34
  ) THEN
    RAISE EXCEPTION 'floor_visits has no enabled BEFORE TRUNCATE trigger';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
     WHERE tgrelid = 'public.floor_table_assignments'::regclass
       AND tgname = 'floor_table_assignments_no_overlap'
       AND NOT tgisinternal AND tgenabled = 'O'
  ) THEN
    RAISE EXCEPTION 'floor_table_assignments has no enabled overlap trigger';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
     WHERE tgrelid = 'public.floor_table_assignments'::regclass
       AND tgname = 'floor_table_assignments_names_a_person'
       AND NOT tgisinternal AND tgenabled = 'O'
  ) THEN
    RAISE EXCEPTION 'floor_table_assignments has no enabled names-a-person trigger';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_index i
     WHERE i.indexrelid = 'public.floor_seatings_one_open_per_table'::regclass
       AND i.indisunique AND i.indpred IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'floor_seatings_one_open_per_table is not a partial unique index';
  END IF;
END
$$;
