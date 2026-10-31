-- Food is up.
--
-- PR5 of the Floor Checker port into Mudavym (ADR 0345; the plan is
-- .planning/08-softwares/floor-checker.md §2 PR5, and §1a's Food-up row:
-- PR5 the data, PR9 the push, PR11 the inbox). One new table, meal_runs: a
-- dish is ready at the pass for a seated party, someone acknowledges it, and
-- someone serves it.
--
-- The founder's rulings, verbatim: Food-up "Include it (Recommended)"; who can
-- raise it, "Any staff (Recommended)" (the checker let managers only,
-- app/meal-actions.ts:136 at 5958689); and pick 5, "Alerts always reach someone: If the
-- table's waiter is off shift, on break or unassigned, Food-up and late
-- alerts go to the cover, then to a working manager, who sees who got it and
-- why."
--
-- Additive only. Migrations auto-apply to production on merge. The version is
-- provisional: it is renumbered past main's newest at merge. Cite this file by
-- its slug.
--
-- The meaning, ported from the checker (~/Projects/checker at 5958689:
-- supabase/migrations/0018_meal_run_alerts.sql, app/meal-actions.ts,
-- lib/meal-alert.ts). The checker kept no table: a meal_ready event, a
-- meal_ack event with a delivered flag (meal-actions.ts:354), and
-- seatings.last_meal_alert_at for a 45-second cooldown (:29). Here a run is a
-- row with three states:
--   ready         raised (checker meal_ready). course is the checker's
--                 drinks | starters | mains | dessert | other, default mains
--                 (meal-alert.ts:18); note is the checker's, at most 140
--                 characters (MEAL_NOTE_MAX, :35), with no control
--                 characters. The checker strips them (:52); the database
--                 refuses them, so the gateway is to clean a note before it
--                 writes (PR9).
--   acknowledged  the checker's "On my way" (meal_ack, delivered false).
--   served        the dish reached the table. The checker's "Delivered · log
--                 visit" (meal_ack, delivered true) from ready is two steps in
--                 one transaction: acknowledged, then served. The visit it
--                 logs is a floor_visits row the gateway writes (PR9).
-- No step is skipped and none goes back. Each step names who and when.
-- A second acknowledgement is refused here; the checker's idempotent second
-- tap is the gateway's to answer from the row (PR9), as is who may
-- acknowledge (the checker: the table's waiter or a manager, :325).
--
-- Who an alert went to, and why (pick 5), is NOT a column here. One run can
-- reach several people, one per step of the chain (waiter, cover, on-break
-- cover, manager step), each for a reason; a column holds one. PR9's ledger
-- (floor_nudges_are_sent_once, keyed on (meal run, kind, threshold)) records
-- each person reached and why, and references a run by (id, restaurant_id),
-- the key this table carries for it. The table's waiter is not copied either:
-- it is read from floor_table_assignments at raised_at (ADR 0346).
--
-- Rules this table follows (PR3's, 20270201120000_a_floor_has_sections_seatings_visits_and_assignments):
--   * restaurant_id NOT NULL, FK to restaurants, ON DELETE CASCADE.
--   * A seating reference is (seating_id, restaurant_id) -> floor_seatings
--     (id, restaurant_id): a run in one house naming another house's seating
--     is refused. NO ACTION: a seating with runs cannot be deleted on its own;
--     the house's cascade, which removes both, can, for a house with no
--     floor_visits row (floor_visits RESTRICTs its house, so a house with a
--     visit cannot be hard-deleted at all: PR3's header, WHAT STILL DELETES A
--     HOUSE).
--   * Actor FKs go to public.users(user_id), never auth.users, ON DELETE SET
--     NULL (ADR 0242:18).
--   * RLS on, a service_role-only policy, REVOKE ALL from public, anon and
--     authenticated; service_role holds SELECT, INSERT and UPDATE only.
--
-- Owed by the plan's PR15, beside the teardown item in PR3's header (WHAT
-- STILL DELETES A HOUSE), not done here: a run refuses a direct DELETE
-- (section 2; T8), and a seating with a run refuses one too (the NO ACTION
-- key above; T3). So for a sim house with runs, listing meal_runs or
-- floor_seatings in scripts/synth/teardown.py DELETE_ORDER ahead of
-- restaurant_tables does not clear them. Of the deletes teardown.py issues,
-- only the house's own (its restaurants row) removes them (T11), and today's
-- DELETE_ORDER runs that one after restaurant_tables. As of 2026-10-31 no
-- code writes a run.

-- ---------------------------------------------------------------------------
-- 1. meal_runs
-- ---------------------------------------------------------------------------
CREATE TABLE public.meal_runs (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id   uuid        NOT NULL REFERENCES public.restaurants(id) ON DELETE CASCADE,
  seating_id      uuid        NOT NULL,
  course          text        NOT NULL DEFAULT 'mains',
  note            text,
  state           text        NOT NULL DEFAULT 'ready',
  -- Any staff (the founder's ruling). Required when raised (trigger); null
  -- only after the person's account was deleted.
  raised_by       uuid        REFERENCES public.users(user_id) ON DELETE SET NULL,
  -- Food-up's own clock starts here (ADR 0345 D2: it climbs at
  -- warn_after_min from its ready time; a visit does not reset it).
  raised_at       timestamptz NOT NULL DEFAULT now(),
  acknowledged_by uuid        REFERENCES public.users(user_id) ON DELETE SET NULL,
  acknowledged_at timestamptz,
  served_by       uuid        REFERENCES public.users(user_id) ON DELETE SET NULL,
  served_at       timestamptz,
  -- When the row was written, set by the trigger.
  created_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT meal_runs_seating_same_house
    FOREIGN KEY (seating_id, restaurant_id)
    REFERENCES public.floor_seatings (id, restaurant_id),
  CONSTRAINT meal_runs_course_known
    CHECK (course IN ('drinks', 'starters', 'mains', 'dessert', 'other')),
  CONSTRAINT meal_runs_note_clean CHECK (
    note IS NULL OR (char_length(note) <= 140 AND btrim(note) <> '' AND note !~ '[[:cntrl:]]')
  ),
  -- Timestamps follow state. It also names the three states: an unknown
  -- state matches none of its branches, so a separate list of states would
  -- never be the CHECK that refuses, and none is kept.
  CONSTRAINT meal_runs_state_follows_timestamps CHECK (
       (state = 'ready'        AND acknowledged_at IS NULL     AND served_at IS NULL)
    OR (state = 'acknowledged' AND acknowledged_at IS NOT NULL AND served_at IS NULL)
    OR (state = 'served'       AND acknowledged_at IS NOT NULL AND served_at IS NOT NULL)
  ),
  CONSTRAINT meal_runs_timestamps_in_order CHECK (
        (acknowledged_at IS NULL OR acknowledged_at >= raised_at)
    AND (served_at IS NULL OR served_at >= acknowledged_at)
  ),
  -- Who implies when. (When does not imply who: an account deletion nulls
  -- the person.)
  CONSTRAINT meal_runs_actor_has_a_time CHECK (
        (acknowledged_by IS NULL OR acknowledged_at IS NOT NULL)
    AND (served_by IS NULL OR served_at IS NOT NULL)
  ),
  CONSTRAINT meal_runs_id_restaurant_key UNIQUE (id, restaurant_id)
);

-- One ready run per course per seating: a second Food-up for the same plates,
-- tapped by another of "any staff" before the first is acknowledged, is
-- refused here rather than raced past the checker's 45-second cooldown.
CREATE UNIQUE INDEX meal_runs_one_ready_per_course
  ON public.meal_runs (seating_id, course) WHERE state = 'ready';

-- Read paths (plan PR9, PR10, PR13): a seating's runs (also the seating FK);
-- a house's runs not yet served (the scanner); a house's night.
CREATE INDEX meal_runs_by_seating_time
  ON public.meal_runs (restaurant_id, seating_id, raised_at);
CREATE INDEX meal_runs_open_by_house
  ON public.meal_runs (restaurant_id, raised_at) WHERE state <> 'served';
CREATE INDEX meal_runs_by_house_time
  ON public.meal_runs (restaurant_id, raised_at);

-- ---------------------------------------------------------------------------
-- 2. A run moves ready -> acknowledged -> served, one step at a time.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.meal_runs_follow_their_states()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_seating_state text;
BEGIN
  IF tg_op = 'TRUNCATE' THEN
    RAISE EXCEPTION 'meal_runs is kept (ADR 0345): TRUNCATE refused'
      USING errcode = 'restrict_violation';
  END IF;

  IF tg_op = 'DELETE' THEN
    -- Only the house's ON DELETE CASCADE, which runs inside another trigger.
    IF pg_trigger_depth() > 1 THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION 'meal_runs is kept (ADR 0345): DELETE refused'
      USING errcode = 'restrict_violation';
  END IF;

  IF tg_op = 'INSERT' THEN
    NEW.created_at := now();
    -- A ready run carrying an acknowledgement or a serve is the CHECKs' to
    -- refuse (meal_runs_state_follows_timestamps, meal_runs_actor_has_a_time).
    IF NEW.state IS DISTINCT FROM 'ready' THEN
      RAISE EXCEPTION 'meal_runs: a run is raised ready; it is acknowledged and served afterwards'
        USING errcode = 'check_violation';
    END IF;
    IF NEW.raised_by IS NULL THEN
      RAISE EXCEPTION 'meal_runs: a run names who raised it (raised_by is null)'
        USING errcode = 'not_null_violation';
    END IF;
    IF NEW.raised_at > now() + interval '1 minute' THEN
      RAISE EXCEPTION 'meal_runs: a run cannot be raised in the future (%)', NEW.raised_at
        USING errcode = 'check_violation';
    END IF;
    -- The party is still at the table. Held until commit, so a Leave cannot
    -- land between this check and the insert. Another house's or a missing
    -- seating is left to the foreign key.
    SELECT s.state INTO v_seating_state
      FROM public.floor_seatings s
     WHERE s.id = NEW.seating_id AND s.restaurant_id = NEW.restaurant_id
       FOR SHARE;
    IF v_seating_state = 'left' THEN
      RAISE EXCEPTION 'meal_runs: seating % has left; food cannot be up for it', NEW.seating_id
        USING errcode = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;

  -- UPDATE. Compared as whole rows minus the step's columns, so a column
  -- added later is covered without editing this function.
  -- (a) ready -> acknowledged, naming who.
  IF OLD.state = 'ready' AND NEW.state = 'acknowledged'
     AND NEW.acknowledged_by IS NOT NULL
     AND (to_jsonb(NEW) - 'state' - 'acknowledged_at' - 'acknowledged_by')
       = (to_jsonb(OLD) - 'state' - 'acknowledged_at' - 'acknowledged_by')
  THEN
    IF NEW.acknowledged_at > now() + interval '1 minute' THEN
      RAISE EXCEPTION 'meal_runs: an acknowledgement cannot be in the future (%)', NEW.acknowledged_at
        USING errcode = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  -- (b) acknowledged -> served, naming who.
  IF OLD.state = 'acknowledged' AND NEW.state = 'served'
     AND NEW.served_by IS NOT NULL
     AND (to_jsonb(NEW) - 'state' - 'served_at' - 'served_by')
       = (to_jsonb(OLD) - 'state' - 'served_at' - 'served_by')
  THEN
    IF NEW.served_at > now() + interval '1 minute' THEN
      RAISE EXCEPTION 'meal_runs: a serve cannot be in the future (%)', NEW.served_at
        USING errcode = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  -- (c) An account deletion: the ON DELETE SET NULL of an actor (ADR
  --     0242:18). Only from inside another trigger; a direct UPDATE has depth 1.
  IF pg_trigger_depth() > 1
     AND (NEW.raised_by IS NULL OR NEW.raised_by = OLD.raised_by)
     AND (NEW.acknowledged_by IS NULL OR NEW.acknowledged_by = OLD.acknowledged_by)
     AND (NEW.served_by IS NULL OR NEW.served_by = OLD.served_by)
     AND (to_jsonb(NEW) - 'raised_by' - 'acknowledged_by' - 'served_by')
       = (to_jsonb(OLD) - 'raised_by' - 'acknowledged_by' - 'served_by')
  THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION
    'meal_runs: % -> % refused. A run moves ready -> acknowledged -> served, one step at a time, naming who, and never back.',
    OLD.state, NEW.state
    USING errcode = 'restrict_violation';
END;
$$;

COMMENT ON FUNCTION public.meal_runs_follow_their_states() IS
  'Keeps meal_runs a one-way state machine: an INSERT is ready, names raised_by, is not in the future and is for a seating that has not left (locked FOR SHARE); an UPDATE may only step ready -> acknowledged or acknowledged -> served, naming who, changing nothing else, or, from a referential action, null a deleted account; DELETE (except the house''s cascade) and TRUNCATE are refused. ADR 0345.';

CREATE TRIGGER meal_runs_states
  BEFORE INSERT OR UPDATE OR DELETE ON public.meal_runs
  FOR EACH ROW EXECUTE FUNCTION public.meal_runs_follow_their_states();
CREATE TRIGGER meal_runs_no_truncate
  BEFORE TRUNCATE ON public.meal_runs
  FOR EACH STATEMENT EXECUTE FUNCTION public.meal_runs_follow_their_states();

-- ---------------------------------------------------------------------------
-- 3. Locked down.
-- ---------------------------------------------------------------------------
ALTER TABLE public.meal_runs ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS meal_runs_service_role ON public.meal_runs;
CREATE POLICY meal_runs_service_role ON public.meal_runs
  FOR ALL TO service_role USING (true) WITH CHECK (true);
-- No DELETE or TRUNCATE for anyone; the trigger refuses them even to the owner.
REVOKE ALL ON public.meal_runs FROM public, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE ON public.meal_runs TO service_role;

COMMENT ON TABLE public.meal_runs IS
  'Food-up: a dish ready for a seated party, then acknowledged, then served, each step naming who and when (ADR 0345; founder: "Include it (Recommended)", raised by "Any staff (Recommended)"). Ported from the checker''s meal_ready / meal_ack events (0018_meal_run_alerts.sql), which kept no table. One ready run per course per seating. Who each alert reached and why (pick 5) is PR9''s per-recipient ledger, keyed to (id, restaurant_id), not a column here.';

-- ---------------------------------------------------------------------------
-- 4. Self-check: the end state this migration promises.
-- ---------------------------------------------------------------------------
DO $$
BEGIN
  IF NOT (SELECT c.relrowsecurity FROM pg_class c
           WHERE c.oid = 'public.meal_runs'::regclass) THEN
    RAISE EXCEPTION 'meal_runs has row level security off';
  END IF;
  IF has_table_privilege('anon', 'public.meal_runs', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
     OR has_table_privilege('authenticated', 'public.meal_runs', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER') THEN
    RAISE EXCEPTION 'meal_runs grants a privilege to anon or authenticated';
  END IF;
  IF has_table_privilege('service_role', 'public.meal_runs', 'DELETE, TRUNCATE') THEN
    RAISE EXCEPTION 'meal_runs lets service_role DELETE or TRUNCATE';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
     WHERE tgrelid = 'public.meal_runs'::regclass
       AND tgname = 'meal_runs_states'
       AND NOT tgisinternal AND tgenabled = 'O' AND tgtype = 31
  ) THEN
    RAISE EXCEPTION 'meal_runs has no enabled BEFORE INSERT OR UPDATE OR DELETE row trigger';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
     WHERE tgrelid = 'public.meal_runs'::regclass
       AND tgname = 'meal_runs_no_truncate'
       AND NOT tgisinternal AND tgenabled = 'O' AND tgtype = 34
  ) THEN
    RAISE EXCEPTION 'meal_runs has no enabled BEFORE TRUNCATE trigger';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_index i
     WHERE i.indexrelid = 'public.meal_runs_one_ready_per_course'::regclass
       AND i.indisunique AND i.indpred IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'meal_runs_one_ready_per_course is not a partial unique index';
  END IF;
END
$$;
