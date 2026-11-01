-- A shift is punched.
--
-- PR5 of the Floor Checker port into Mudavym (ADR 0345; the plan is
-- .planning/08-softwares/floor-checker.md §2 PR5). One new table,
-- shift_punches: the actual in and out times of a person on the roster,
-- against a nullable planned shift. Under ADR 0345 D1 (OD-235, 0345:273-294;
-- the executor's call under the founder's 2026-10-31T16:57:09Z delegation) a
-- punch is a draft beside the plan: ADR 0215's day-end sheet, when it is
-- built, opens each planned shift with its punched start and end, and a
-- manager marks every shift there (0345:277, :280). No punch re-prices
-- labor_cost by itself (0345:281): the one path from a punch to it is pick
-- 3's manager tap, which records the sum of a shift's closed pairs through
-- /team's updateShift, and that UPDATE re-prices labor_cost. The founder's
-- pick 10, verbatim: "One Clock-in button works the same
-- from the floor phone and from My Shifts, and the /team week shows punched
-- times beside planned ones. This is your 'interworkable with /team'. It
-- amends ADR 0215; wages stay on planned hours." Nothing here reads or writes
-- shifts.labor_cost, team_members.hourly_wage or team_member_wage_changes.
--
-- Additive only: the one change to an existing object is a new unique index
-- on shifts (id, restaurant_id), which cannot hold a duplicate because id is
-- already the primary key. Migrations auto-apply to production on merge.
--
-- The version is provisional: it is renumbered past main's newest at merge.
-- Cite this file by its slug.
--
-- What a punch is (plan PR5; ADR 0345 D1):
--   * A row is one punched interval [clocked_in_at, clocked_out_at). It is
--     written open by a Clock in tap and closed, once, by a Clock out or an On
--     break tap. Open means clocked_out_at is null.
--   * On break and Back are an out-and-in pair: On break closes the open
--     punch with clocked_out_reason 'break'; Back opens a new punch whose
--     resumes_punch_id names it. A closed pair is what may pre-fill a break:
--     under D1 the sheet's break opens from the shift's closed On break /
--     Back pairs when it has any, as their sum, and an open pair adds
--     nothing; the pairs pre-fill a break only in a Turkish house (0345:278).
--     An On break with no Back pairs with nothing: a later plain Clock in
--     names no punch.
--   * Each tap carries its source: 'floor_me' (/floor/me), 'my_shifts' (My
--     Shifts) or 'manager' (manager-added), for the in and for the out.
--   * A manager's correction is a new row naming the punch it corrects
--     (corrects_punch_id), closed when written; it does not edit the original.
--     The punch that counts is the newest in its chain (the row nothing
--     corrects).
--
-- How it fits the 2026-12 /team invariants:
--   * Wages are the owner's (20261201110000_a_wage_is_the_owners_and_every_change_is_kept):
--     this file adds no wage column and touches no wage table. The claim
--     ADR-0345-D1-NO-WAGE-OR-PAYROLL-SOURCE-READS-SHIFT-PUNCHES (claims.d,
--     feat-a-shift-is-punched-and-food-is-up.jsonl) checks, in any letter
--     case, that no .ts file in apps/api-gateway/src outside *.spec.ts and
--     *.test.ts whose text names labor_cost or laborCost names shift_punch.
--     Today that set is exactly the three files that price a shift
--     (schedule.service.ts, team.service.ts, pay-rules.ts; 0345:281). The
--     claim's text says what it does not catch.
--   * Shifts outlive a removal (20261201110200_a_persons_shifts_and_leave_outlive_their_removal:26-37):
--     member_id is team_members.id with NO foreign key, for the same reason as
--     shifts.member_id and team_member_wage_changes.member_id
--     (20261201110000:80-85): a row that must outlive its person's removal
--     cannot be pinned to a row the removal deletes. A new Clock in is checked
--     against the live roster here, at insert; a clock-out or a correction is
--     not, so a removed person's open punch can still be closed or corrected.
--   * A removal mid-shift splits the shift (20261201130000_a_removal_mid_shift_splits_the_shift):
--     release_leaving_shifts keeps the worked part on the same shifts row, so
--     an open punch against it stays linked to the worked part and stays
--     open; nothing is guessed for its clock-out (PR9a flags it). The rest,
--     a new open shift, has no punch.
--   * A deleted shift (deleteShift, or the five-year purge) nulls shift_id
--     only (ON DELETE SET NULL (shift_id), the
--     20261115000000_a_price_names_its_paper_and_its_messenger.sql:71-72,132
--     form): what was punched is kept without the plan it was punched against.
--
-- Rules this table follows (PR3's, 20270201120000_a_floor_has_sections_seatings_visits_and_assignments):
--   * restaurant_id NOT NULL, FK to restaurants, ON DELETE CASCADE: a punch
--     goes with its house, as the wage record does (20261201110000). The
--     trigger (section 3) lets a DELETE through only from inside another
--     trigger once the house row is gone as the deleting role sees it. That
--     is the case in that cascade, from a plain house delete (T12) or one
--     issued from inside a trigger (T15), and in a nested DELETE of a punch
--     whose house row is gone while its accounts, roster and shifts stand
--     (T14). A direct DELETE is refused, even of a punch whose house row is
--     gone (T5), and so is a DELETE from inside any other trigger while the
--     deleting role can still see the house row (T13), a house with no
--     account and no shift included (T15).
--   * A shift reference is (shift_id, restaurant_id) -> shifts (id,
--     restaurant_id), so a punch cannot name another house's shift; a Back or
--     a correction names (id, restaurant_id, member_id), so it cannot name
--     another person's punch or another house's.
--   * Actor FKs (clocked_in_by, clocked_out_by) go to public.users(user_id),
--     never auth.users (CLAUDE.md; ADR 0026), ON DELETE SET NULL: deleting an
--     account keeps the punch with the recorder's id gone (ADR 0242:18), the
--     rule PR3's floor tables and team_member_wage_changes.changed_by follow.
--   * RLS on, a service_role-only policy, REVOKE ALL from public, anon and
--     authenticated; service_role holds SELECT, INSERT and UPDATE only.
--
-- How long a punch is kept is ADR 0345 D1's (0345:280): as ADR 0346 D10
-- keeps a leaver's floor figures, until counsel answers ADR 0218's retention
-- item, and not on ADR 0215 item 20's five-year clock. What this file does
-- for it, and no more:
--   * Nothing here expires a punch, and this file joins none of that clock's
--     parts (team_member_departure_recorded,
--     purge_expired_shift_and_leave_records, purge_expired_wage_records'
--     departure cleanup, tmd_guard).
--   * A person's removal from the roster deletes none of their punches (T9).
--   * A shift the clock deletes leaves its punches with their times and
--     person (ON DELETE SET NULL (shift_id), above; T9 deletes a shift).
--   * Two deletes elsewhere do reach a punch. Its house's own deletion takes
--     it (the restaurants cascade, restaurant_id's rule above; T12). An
--     account's deletion nulls clocked_in_by and clocked_out_by where they
--     name it, and keeps the punch and its times (ON DELETE SET NULL, above;
--     T10).

-- ---------------------------------------------------------------------------
-- 1. A shift key that carries its house.
-- ---------------------------------------------------------------------------
CREATE UNIQUE INDEX IF NOT EXISTS shifts_id_restaurant_key
  ON public.shifts (id, restaurant_id);

-- ---------------------------------------------------------------------------
-- 2. shift_punches
-- ---------------------------------------------------------------------------
CREATE TABLE public.shift_punches (
  id                      uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id           uuid        NOT NULL REFERENCES public.restaurants(id) ON DELETE CASCADE,
  -- team_members.id, with no foreign key (header).
  member_id               uuid        NOT NULL,
  -- The planned shift punched against, as it was at the tap; null for a punch
  -- with no planned shift, or once that shift is deleted. Readers find a
  -- person's punches by member_id, not through the shift, which can change
  -- hands after the tap.
  shift_id                uuid,
  source                  text        NOT NULL,
  clocked_in_at           timestamptz NOT NULL DEFAULT now(),
  -- Who recorded the in: the person, or the manager who added or corrected
  -- it. Required when written (trigger); null only after an account deletion.
  clocked_in_by           uuid        REFERENCES public.users(user_id) ON DELETE SET NULL,
  -- Back: the On break punch this one resumes.
  resumes_punch_id        uuid,
  clocked_out_at          timestamptz,
  clocked_out_by          uuid        REFERENCES public.users(user_id) ON DELETE SET NULL,
  clocked_out_source      text,
  clocked_out_reason      text,
  -- When the clock-out was recorded, set by the trigger. With created_at it
  -- shows a back-dated tap (an offline replay, or a manager's late close).
  clocked_out_recorded_at timestamptz,
  -- A manager's correction: the punch it replaces, which stays unchanged.
  corrects_punch_id       uuid,
  -- When the row was written, set by the trigger.
  created_at              timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT shift_punches_shift_same_house
    FOREIGN KEY (shift_id, restaurant_id)
    REFERENCES public.shifts (id, restaurant_id) ON DELETE SET NULL (shift_id),
  CONSTRAINT shift_punches_source_known
    CHECK (source IN ('floor_me', 'my_shifts', 'manager')),
  CONSTRAINT shift_punches_out_source_known
    CHECK (clocked_out_source IS NULL OR clocked_out_source IN ('floor_me', 'my_shifts', 'manager')),
  CONSTRAINT shift_punches_out_reason_known
    CHECK (clocked_out_reason IS NULL OR clocked_out_reason IN ('clock_out', 'break')),
  CONSTRAINT shift_punches_out_after_in
    CHECK (clocked_out_at IS NULL OR clocked_out_at > clocked_in_at),
  -- A clock-out is whole or absent: its time, source, reason and record time
  -- together. Who implies when. (When does not imply who: an account
  -- deletion nulls the person.)
  CONSTRAINT shift_punches_out_is_whole CHECK (
        (clocked_out_at IS NULL) = (clocked_out_source IS NULL)
    AND (clocked_out_at IS NULL) = (clocked_out_reason IS NULL)
    AND (clocked_out_at IS NULL) = (clocked_out_recorded_at IS NULL)
    AND (clocked_out_by IS NULL OR clocked_out_at IS NOT NULL)
  ),
  CONSTRAINT shift_punches_correction_is_a_managers
    CHECK (corrects_punch_id IS NULL OR (source = 'manager' AND clocked_out_source = 'manager')),
  CONSTRAINT shift_punches_id_restaurant_member_key
    UNIQUE (id, restaurant_id, member_id)
);

ALTER TABLE public.shift_punches
  ADD CONSTRAINT shift_punches_resumes_same_person
  FOREIGN KEY (resumes_punch_id, restaurant_id, member_id)
  REFERENCES public.shift_punches (id, restaurant_id, member_id);
ALTER TABLE public.shift_punches
  ADD CONSTRAINT shift_punches_corrects_same_person
  FOREIGN KEY (corrects_punch_id, restaurant_id, member_id)
  REFERENCES public.shift_punches (id, restaurant_id, member_id);

-- At most one open punch per person per house. A correction is closed when
-- written, so it never counts here. Two open punches always overlap, so the
-- overlap trigger refuses a second one first; this index is the floor that
-- holds where a trigger cannot see a concurrent row (REPEATABLE READ).
CREATE UNIQUE INDEX shift_punches_one_open_per_person
  ON public.shift_punches (restaurant_id, member_id) WHERE clocked_out_at IS NULL;
-- One Back per On break (a correction of a Back repeats its resumes_punch_id),
-- and one correction per punch: a second correction corrects the first.
CREATE UNIQUE INDEX shift_punches_one_back_per_break
  ON public.shift_punches (resumes_punch_id)
  WHERE resumes_punch_id IS NOT NULL AND corrects_punch_id IS NULL;
CREATE UNIQUE INDEX shift_punches_one_correction_each
  ON public.shift_punches (corrects_punch_id) WHERE corrects_punch_id IS NOT NULL;

-- Read paths (plan PR5a, PR5b, PR9, PR9a): a person's punches by time (also
-- the overlap guard); a house's punches for a week; a shift's punches (also
-- the shift FK's SET NULL).
CREATE INDEX shift_punches_by_person_time
  ON public.shift_punches (restaurant_id, member_id, clocked_in_at);
CREATE INDEX shift_punches_by_house_time
  ON public.shift_punches (restaurant_id, clocked_in_at);
CREATE INDEX shift_punches_by_shift
  ON public.shift_punches (shift_id) WHERE shift_id IS NOT NULL;

-- ---------------------------------------------------------------------------
-- 3. A punch is kept: written once, closed once, corrected by a new row.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.shift_punches_are_kept()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_target       public.shift_punches%ROWTYPE;
  v_shift_member uuid;
  v_shift_state  text;
BEGIN
  IF tg_op = 'TRUNCATE' THEN
    RAISE EXCEPTION 'shift_punches is kept (ADR 0345 D1): TRUNCATE refused'
      USING errcode = 'restrict_violation';
  END IF;

  IF tg_op = 'DELETE' THEN
    -- The house's cascade is the DELETE meant to pass (restaurant_id's rule,
    -- header). The test is two parts: from inside another trigger, at any
    -- depth past 1, as that ON DELETE CASCADE runs (T12; T15 at depth 3),
    -- and the house's restaurants row gone as this role sees it. Any nested
    -- DELETE that meets both passes, the cascade's or not (T14). A direct
    -- DELETE has depth 1 and is refused (T5); a nested DELETE while this role
    -- can still see the house row finds it, and is refused (T13, T15).
    IF pg_trigger_depth() > 1
       AND NOT EXISTS (SELECT 1 FROM public.restaurants r WHERE r.id = OLD.restaurant_id) THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION 'shift_punches is kept (ADR 0345 D1): DELETE refused. A wrong punch is corrected by a new row (corrects_punch_id).'
      USING errcode = 'restrict_violation';
  END IF;

  IF tg_op = 'INSERT' THEN
    NEW.created_at := now();
    IF NEW.clocked_in_by IS NULL THEN
      RAISE EXCEPTION 'shift_punches: a punch names who recorded it (clocked_in_by is null)'
        USING errcode = 'not_null_violation';
    END IF;
    -- Back-dating is allowed (an offline replay, a manager's entry) and shows
    -- against created_at; a time ahead of the server is refused, with a
    -- minute's grace for a phone's clock.
    IF NEW.clocked_in_at > now() + interval '1 minute' THEN
      RAISE EXCEPTION 'shift_punches: a clock-in cannot be in the future (%)', NEW.clocked_in_at
        USING errcode = 'check_violation';
    END IF;

    IF NEW.corrects_punch_id IS NULL THEN
      -- A tap: Clock in, or Back. Written open; the clock-out closes it. Any
      -- other part of a clock-out without its time is shift_punches_out_is_whole's
      -- to refuse.
      IF NEW.clocked_out_at IS NOT NULL THEN
        RAISE EXCEPTION 'shift_punches: a punch is written open and closed by its clock-out'
          USING errcode = 'check_violation';
      END IF;
      IF NOT EXISTS (
        SELECT 1 FROM public.team_members m
         WHERE m.id = NEW.member_id AND m.restaurant_id = NEW.restaurant_id
      ) THEN
        RAISE EXCEPTION 'shift_punches: % is not on this house''s roster', NEW.member_id
          USING errcode = 'foreign_key_violation';
      END IF;
      IF NEW.resumes_punch_id IS NOT NULL THEN
        -- A missing or another person's punch is left to the foreign key.
        SELECT * INTO v_target FROM public.shift_punches p
         WHERE p.id = NEW.resumes_punch_id
           AND p.restaurant_id = NEW.restaurant_id
           AND p.member_id = NEW.member_id;
        IF FOUND AND v_target.clocked_out_reason IS DISTINCT FROM 'break' THEN
          RAISE EXCEPTION 'shift_punches: Back resumes an On break; punch % did not end in one', NEW.resumes_punch_id
            USING errcode = 'check_violation';
        END IF;
        IF FOUND AND EXISTS (
          SELECT 1 FROM public.shift_punches c WHERE c.corrects_punch_id = v_target.id
        ) THEN
          RAISE EXCEPTION 'shift_punches: punch % was corrected; Back resumes its newest correction', NEW.resumes_punch_id
            USING errcode = 'check_violation';
        END IF;
      END IF;
    ELSE
      -- A manager's correction: a new row, closed, the original unchanged. It
      -- names who closed it. Its clock-out time follows from keeping the
      -- original's clock-out reason (below) and shift_punches_out_is_whole.
      IF NEW.clocked_out_by IS NULL THEN
        RAISE EXCEPTION 'shift_punches: a correction names the manager who closed it (clocked_out_by is null)'
          USING errcode = 'check_violation';
      END IF;
      IF NEW.clocked_out_at > now() + interval '1 minute' THEN
        RAISE EXCEPTION 'shift_punches: a clock-out cannot be in the future (%)', NEW.clocked_out_at
          USING errcode = 'check_violation';
      END IF;
      SELECT * INTO v_target FROM public.shift_punches p
       WHERE p.id = NEW.corrects_punch_id
         AND p.restaurant_id = NEW.restaurant_id
         AND p.member_id = NEW.member_id;
      -- It keeps the punch's clock-out reason and its Back link. An open
      -- punch has no reason yet, so it cannot be corrected: it is closed by
      -- its clock-out.
      IF FOUND AND (NEW.clocked_out_reason IS DISTINCT FROM v_target.clocked_out_reason
                    OR NEW.resumes_punch_id IS DISTINCT FROM v_target.resumes_punch_id) THEN
        RAISE EXCEPTION 'shift_punches: a correction of punch % changes its times or its shift, not whether it was a break or a Back; an open punch is closed by its clock-out, not corrected', NEW.corrects_punch_id
          USING errcode = 'check_violation';
      END IF;
      NEW.clocked_out_recorded_at := now();
    END IF;

    IF NEW.shift_id IS NOT NULL THEN
      -- Another house's or a missing shift is left to the foreign key.
      SELECT s.member_id, s.state INTO v_shift_member, v_shift_state
        FROM public.shifts s
       WHERE s.id = NEW.shift_id AND s.restaurant_id = NEW.restaurant_id;
      IF FOUND AND (v_shift_member IS DISTINCT FROM NEW.member_id
                    OR v_shift_state IN ('open', 'callout')) THEN
        RAISE EXCEPTION 'shift_punches: shift % is not this person''s planned shift', NEW.shift_id
          USING errcode = 'check_violation';
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  -- UPDATE.
  -- (a) The clock-out (Clock out or On break): once, naming who, nothing else
  --     changed. Compared as whole rows minus the clock-out's columns, so a
  --     column added later is covered without editing this function.
  IF OLD.clocked_out_at IS NULL
     AND NEW.clocked_out_at IS NOT NULL
     AND NEW.clocked_out_by IS NOT NULL
     AND (to_jsonb(NEW) - 'clocked_out_at' - 'clocked_out_by' - 'clocked_out_source'
                        - 'clocked_out_reason' - 'clocked_out_recorded_at')
       = (to_jsonb(OLD) - 'clocked_out_at' - 'clocked_out_by' - 'clocked_out_source'
                        - 'clocked_out_reason' - 'clocked_out_recorded_at')
  THEN
    IF NEW.clocked_out_at > now() + interval '1 minute' THEN
      RAISE EXCEPTION 'shift_punches: a clock-out cannot be in the future (%)', NEW.clocked_out_at
        USING errcode = 'check_violation';
    END IF;
    NEW.clocked_out_recorded_at := now();
    RETURN NEW;
  END IF;
  -- (b) The shape of a referential action: a deleted shift's ON DELETE SET
  --     NULL (shift_id), or a deleted account's SET NULL of clocked_in_by or
  --     clocked_out_by (ADR 0242:18): those only nulled, nothing else changed,
  --     and only from inside another trigger, which is where the referential
  --     action runs (a direct UPDATE has depth 1). The trigger cannot tell
  --     whether a shift or an account was deleted, so any nested UPDATE of
  --     that shape passes (T13).
  IF pg_trigger_depth() > 1
     AND (NEW.shift_id IS NULL OR NEW.shift_id = OLD.shift_id)
     AND (NEW.clocked_in_by IS NULL OR NEW.clocked_in_by = OLD.clocked_in_by)
     AND (NEW.clocked_out_by IS NULL OR NEW.clocked_out_by = OLD.clocked_out_by)
     AND (to_jsonb(NEW) - 'shift_id' - 'clocked_in_by' - 'clocked_out_by')
       = (to_jsonb(OLD) - 'shift_id' - 'clocked_in_by' - 'clocked_out_by')
  THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION
    'shift_punches is kept (ADR 0345 D1): UPDATE refused. A punch is closed once by its clock-out; a manager corrects it with a new row (corrects_punch_id), never by editing it.'
    USING errcode = 'restrict_violation';
END;
$$;

COMMENT ON FUNCTION public.shift_punches_are_kept() IS
  'Keeps shift_punches: a tap is written open by its recorder and is on the house''s roster; a Back resumes an uncorrected On break of the same person; a correction is written closed by a manager and keeps its original''s break/Back shape; a named shift is the person''s own planned (not open, not call-out) shift; no time is ahead of the server by more than a minute. An UPDATE may only close an open punch once or, from inside another trigger (as a deleted shift''s or account''s SET NULL runs), only null shift_id, clocked_in_by or clocked_out_by; a DELETE passes only from inside another trigger (as the house''s cascade runs) once the punch''s house row is gone as the deleting role sees it, and TRUNCATE is refused. ADR 0345 D1.';

CREATE TRIGGER shift_punches_kept
  BEFORE INSERT OR UPDATE OR DELETE ON public.shift_punches
  FOR EACH ROW EXECUTE FUNCTION public.shift_punches_are_kept();
CREATE TRIGGER shift_punches_no_truncate
  BEFORE TRUNCATE ON public.shift_punches
  FOR EACH STATEMENT EXECUTE FUNCTION public.shift_punches_are_kept();

-- ---------------------------------------------------------------------------
-- 4. A person's punches in a house do not overlap.
-- ---------------------------------------------------------------------------
-- Counted over the punches that stand: a punch a correction replaces is out,
-- and a correction is not compared with what it corrects. A trigger, not an
-- EXCLUDE constraint: "the punch that stands" is not a column, and an
-- exclusion needs btree_gist, which no migration in this corpus creates.
-- On INSERT only: the kept trigger never lets clocked_in_at change, and a
-- clock-out only shortens an open interval, so an UPDATE cannot make one.
CREATE OR REPLACE FUNCTION public.shift_punches_do_not_overlap()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_clash uuid;
BEGIN
  -- One writer per person per house at a time, so two concurrent writes
  -- cannot each see no clash. Held to the end of the transaction; assumes
  -- READ COMMITTED (the gateway's), as PR3's assignment guard does.
  PERFORM pg_advisory_xact_lock(
    hashtextextended('shift_punches:' || NEW.restaurant_id::text || ':' || NEW.member_id::text, 0));

  -- A backwards interval is shift_punches_out_after_in's to refuse.
  IF NEW.clocked_out_at IS NOT NULL AND NEW.clocked_out_at <= NEW.clocked_in_at THEN
    RETURN NEW;
  END IF;

  -- The house filter is shift_punches_by_person_time's prefix; member_id
  -- alone already names one house's roster row.
  SELECT p.id INTO v_clash
    FROM public.shift_punches p
   WHERE p.restaurant_id = NEW.restaurant_id
     AND p.member_id = NEW.member_id
     AND p.id IS DISTINCT FROM NEW.corrects_punch_id
     AND NOT EXISTS (
       SELECT 1 FROM public.shift_punches c WHERE c.corrects_punch_id = p.id)
     AND tstzrange(p.clocked_in_at, p.clocked_out_at, '[)')
      && tstzrange(NEW.clocked_in_at, NEW.clocked_out_at, '[)')
   LIMIT 1;
  IF v_clash IS NOT NULL THEN
    RAISE EXCEPTION 'shift_punches: % already has a punch (%) over that time', NEW.member_id, v_clash
      USING errcode = 'exclusion_violation';
  END IF;
  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION public.shift_punches_do_not_overlap() IS
  'Refuses a shift_punches row overlapping another standing punch of the same person in the same house (exclusion_violation); a corrected punch does not stand, and a correction is not compared with what it corrects. Serialised per person by a transaction advisory lock; assumes READ COMMITTED. ADR 0345 D1.';

CREATE TRIGGER shift_punches_no_overlap
  BEFORE INSERT ON public.shift_punches
  FOR EACH ROW EXECUTE FUNCTION public.shift_punches_do_not_overlap();

-- ---------------------------------------------------------------------------
-- 5. Locked down.
-- ---------------------------------------------------------------------------
ALTER TABLE public.shift_punches ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS shift_punches_service_role ON public.shift_punches;
CREATE POLICY shift_punches_service_role ON public.shift_punches
  FOR ALL TO service_role USING (true) WITH CHECK (true);
-- No role is granted DELETE or TRUNCATE here: the REVOKE takes every
-- privilege from public, anon, authenticated and service_role, and the GRANT
-- gives service_role back SELECT, INSERT and UPDATE (T1; self-check, section
-- 6). A REVOKE cannot take the table owner's own privileges, so the owner,
-- like a superuser, still holds DELETE and TRUNCATE. The keep-trigger
-- (section 3) refuses TRUNCATE and every DELETE but a nested one once the
-- house row is gone, whatever the role, but only while it is enabled and the
-- session's replication role is not replica: the owner or a superuser can
-- step past it (ALTER TABLE ... DISABLE TRIGGER, or session_replication_role
-- = replica, as T5's orphan case does). Its house check reads restaurants as
-- the deleting role sees it, so a role later granted DELETE that RLS keeps
-- from seeing a house's row would pass it from inside a trigger while the
-- house stands. The self-check refuses that grant, when this migration runs,
-- to anon, authenticated and service_role only.
REVOKE ALL ON public.shift_punches FROM public, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE ON public.shift_punches TO service_role;

COMMENT ON TABLE public.shift_punches IS
  'Punched times: one row per punched interval of a roster member (member_id = team_members.id, no FK, ADR 0215: it outlives a removal) against an optional planned shift. ADR 0345 D1 (OD-235): punches are a draft that pre-fills ADR 0215''s day-end sheet when it is built, a manager marks every shift, and no punch re-prices labor_cost by itself (pick 10: "wages stay on planned hours"). On break / Back are an out-and-in pair (resumes_punch_id); a manager''s correction is a new row (corrects_punch_id) that does not edit the original. One open punch per person per house; no two standing punches of a person overlap. Kept with no expiry under ADR 0345 D1, until counsel answers ADR 0218''s retention item: nothing here expires a punch, punches are off ADR 0215''s five-year clock, and neither a removal from the roster nor a deleted shift deletes one. The house''s own deletion takes them, and an account''s deletion nulls clocked_in_by and clocked_out_by where they name it.';

-- ---------------------------------------------------------------------------
-- 6. Self-check: the end state this migration promises.
-- ---------------------------------------------------------------------------
DO $$
BEGIN
  IF NOT (SELECT c.relrowsecurity FROM pg_class c
           WHERE c.oid = 'public.shift_punches'::regclass) THEN
    RAISE EXCEPTION 'shift_punches has row level security off';
  END IF;
  IF has_table_privilege('anon', 'public.shift_punches', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
     OR has_table_privilege('authenticated', 'public.shift_punches', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER') THEN
    RAISE EXCEPTION 'shift_punches grants a privilege to anon or authenticated';
  END IF;
  IF has_table_privilege('service_role', 'public.shift_punches', 'DELETE, TRUNCATE') THEN
    RAISE EXCEPTION 'shift_punches lets service_role DELETE or TRUNCATE';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
     WHERE tgrelid = 'public.shift_punches'::regclass
       AND tgname = 'shift_punches_kept'
       AND NOT tgisinternal AND tgenabled = 'O' AND tgtype = 31
  ) THEN
    RAISE EXCEPTION 'shift_punches has no enabled BEFORE INSERT OR UPDATE OR DELETE row trigger';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
     WHERE tgrelid = 'public.shift_punches'::regclass
       AND tgname = 'shift_punches_no_truncate'
       AND NOT tgisinternal AND tgenabled = 'O' AND tgtype = 34
  ) THEN
    RAISE EXCEPTION 'shift_punches has no enabled BEFORE TRUNCATE trigger';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
     WHERE tgrelid = 'public.shift_punches'::regclass
       AND tgname = 'shift_punches_no_overlap'
       AND NOT tgisinternal AND tgenabled = 'O' AND tgtype = 7
  ) THEN
    RAISE EXCEPTION 'shift_punches has no enabled BEFORE INSERT overlap trigger';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_index i
     WHERE i.indexrelid = 'public.shift_punches_one_open_per_person'::regclass
       AND i.indisunique AND i.indpred IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'shift_punches_one_open_per_person is not a partial unique index';
  END IF;
END
$$;
