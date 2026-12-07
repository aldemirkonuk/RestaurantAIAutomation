-- A draft reads the pages its first read missed, again (r114 menu, DD-r113-26).
-- `read_state` stays the first read's: a re-read never sets it to 'reading',
-- because the stale-read sweep and a failed read's catch both drop EVERY line
-- of a version in that state. The re-read has its own guard and its own result.
--
-- reread_started_at: set by the one call that won the re-read (a conditional
--   update on NULL, or on a start older than half an hour, so a gateway that
--   died mid-read does not hold the draft for ever); NULL when none is running.
-- reread_outcome: how the last re-read ended, for the page to say:
--   {state: done | failed, at, pages: [{first, last}], added, same, failure}.
-- Nullable, no default, no backfill. Ships before the gateway change that uses it.

ALTER TABLE public.restaurant_menus
  ADD COLUMN IF NOT EXISTS reread_started_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS reread_outcome JSONB;

COMMENT ON COLUMN public.restaurant_menus.reread_started_at IS
  'When the running re-read of missed pages began; NULL = none running. Never read_state: that one belongs to the first read.';
COMMENT ON COLUMN public.restaurant_menus.reread_outcome IS
  '{state: done | failed, at, pages: [{first, last}], added, same, failure} of the last re-read of missed pages; NULL = never re-read.';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                  WHERE conname = 'restaurant_menus_reread_outcome_is_an_object'
                    AND conrelid = to_regclass('public.restaurant_menus')) THEN
    ALTER TABLE public.restaurant_menus
      ADD CONSTRAINT restaurant_menus_reread_outcome_is_an_object
      CHECK (reread_outcome IS NULL OR jsonb_typeof(reread_outcome) = 'object');
  END IF;
END
$$;
