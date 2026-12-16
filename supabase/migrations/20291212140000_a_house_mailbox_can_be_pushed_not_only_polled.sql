-- Gmail push for the house inbox (DD-r114-11 / DD-r115-11, mail-r115-7, 1/3: SQL).
--
-- The house inbox is read by a 5-minute poll (house-inbox.cron.ts). Gmail can
-- instead tell us the moment a mailbox changes: users.watch publishes
-- {emailAddress, historyId} to a Pub/Sub topic, and a push subscription POSTs
-- it to the gateway. This migration holds the state that needs:
--
--   house_inbox_watches   one row per reading grant that is watched: which
--                         mailbox it is (the push names a mailbox, never a
--                         grant or a house), when the watch lapses, the highest
--                         historyId a push has brought, and the last failure.
--   house_inbox_push_seen the one write a verified push makes. It names the
--                         live grants watching that mailbox and says, per
--                         grant, whether this push is newer than any seen
--                         before; a redelivered or older push is "not fresh"
--                         and reads nothing.
--
-- What this does NOT do: create a topic, a subscription or a watch. Those are
-- founder-account steps (DD-r115-11). Until they exist, this table is empty
-- and the 5-minute poll stays the only reader. The poll is never retired by
-- this: push only makes a read happen sooner.
--
-- Why a table and not columns on house_inbox_cursors: the cursor row carries a
-- read lease (claim/renew/release) and is written by every read; a watch is
-- registered and renewed on its own clock and is read by the push path and the
-- status line. Two writers on one row would make each one's update race the
-- other's.

CREATE TABLE IF NOT EXISTS public.house_inbox_watches (
  connection_id UUID PRIMARY KEY
    REFERENCES public.integration_oauth_connections(id) ON DELETE CASCADE,
  restaurant_id UUID NOT NULL REFERENCES public.restaurants(id) ON DELETE CASCADE,
  -- The mailbox address users.getProfile gave at watch time, lower-cased. A
  -- read grant stores no address, and the push names only this.
  account_email TEXT NOT NULL
    CHECK (account_email = lower(btrim(account_email)) AND position('@' IN account_email) > 1),
  -- The historyId users.watch answered with, and when that watch lapses (Gmail: 7 days).
  watch_history_id BIGINT CHECK (watch_history_id IS NULL OR watch_history_id >= 0),
  watch_expires_at TIMESTAMPTZ,
  -- The highest historyId a verified push has brought. A push at or below it is a replay.
  push_history_id BIGINT CHECK (push_history_id IS NULL OR push_history_id >= 0),
  last_push_at TIMESTAMPTZ,
  -- The last failure of the watch or of a pushed read, in words. NULL means the
  -- last attempt did not fail; it does NOT mean a push ever came (last_push_at).
  push_error TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS house_inbox_watches_account_email_idx
  ON public.house_inbox_watches (account_email);
CREATE INDEX IF NOT EXISTS house_inbox_watches_restaurant_idx
  ON public.house_inbox_watches (restaurant_id);

COMMENT ON TABLE public.house_inbox_watches IS
  'Gmail push state for a house reading grant (DD-r115-11). One row per watched grant; empty until a founder-made Pub/Sub topic and a watch exist. Holds a mailbox address and history ids, never a subject, sender or message id. RLS on, service_role only.';

ALTER TABLE public.house_inbox_watches ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS house_inbox_watches_service_role ON public.house_inbox_watches;
CREATE POLICY house_inbox_watches_service_role
  ON public.house_inbox_watches
  FOR ALL TO service_role USING (true) WITH CHECK (true);
REVOKE ALL ON public.house_inbox_watches FROM anon, authenticated;

-- A verified push for one mailbox. Returns the LIVE grants watching it, each
-- with `fresh`: true only when this historyId is above every one seen before.
-- The row lock serialises two deliveries of the same push, so exactly one is fresh.
CREATE OR REPLACE FUNCTION public.house_inbox_push_seen(p_account_email TEXT, p_history_id BIGINT)
RETURNS TABLE (connection_id UUID, restaurant_id UUID, fresh BOOLEAN)
LANGUAGE sql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
  WITH hit AS (
    SELECT w.connection_id, w.push_history_id
      FROM public.house_inbox_watches w
      JOIN public.integration_oauth_connections c ON c.id = w.connection_id
     WHERE w.account_email = lower(btrim(p_account_email))
       AND c.revoked_at IS NULL
       AND c.restaurant_id = w.restaurant_id
       AND p_history_id IS NOT NULL AND p_history_id >= 0
       FOR UPDATE OF w
  )
  UPDATE public.house_inbox_watches w
     SET last_push_at = now(),
         push_history_id = greatest(coalesce(w.push_history_id, 0), p_history_id),
         updated_at = now()
    FROM hit
   WHERE w.connection_id = hit.connection_id
  RETURNING w.connection_id, w.restaurant_id, (p_history_id > coalesce(hit.push_history_id, 0));
$$;

REVOKE ALL ON FUNCTION public.house_inbox_push_seen(TEXT, BIGINT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.house_inbox_push_seen(TEXT, BIGINT) TO service_role;

-- A history id and an expiry belong to ONE mailbox's watch. When a grant is
-- revoked, consented again (which may be another Google account: a read grant
-- stores no address, but every consent writes a new receipt) or moved to another
-- house, its watch row goes, so nothing of the old mailbox judges the new one and
-- the gateway registers a fresh watch. A token refresh changes none of these.
CREATE OR REPLACE FUNCTION public.house_inbox_watch_ends_with_its_grant()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp
AS $$
BEGIN
  DELETE FROM public.house_inbox_watches w WHERE w.connection_id = NEW.id;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS house_inbox_watch_ends_with_its_grant ON public.integration_oauth_connections;
CREATE TRIGGER house_inbox_watch_ends_with_its_grant
  AFTER UPDATE ON public.integration_oauth_connections
  FOR EACH ROW
  WHEN (OLD.revoked_at IS DISTINCT FROM NEW.revoked_at
     OR OLD.restaurant_id IS DISTINCT FROM NEW.restaurant_id
     OR OLD.consent_receipt_id IS DISTINCT FROM NEW.consent_receipt_id)
  EXECUTE FUNCTION public.house_inbox_watch_ends_with_its_grant();

-- The same rule on the row itself: a watch written over with another address or
-- house starts with no pushes seen. A renewal of the same mailbox keeps them.
CREATE OR REPLACE FUNCTION public.house_inbox_watch_restarts_for_another_mailbox()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp
AS $$
BEGIN
  NEW.push_history_id := NULL;
  NEW.last_push_at := NULL;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS house_inbox_watch_restarts_for_another_mailbox ON public.house_inbox_watches;
CREATE TRIGGER house_inbox_watch_restarts_for_another_mailbox
  BEFORE UPDATE ON public.house_inbox_watches
  FOR EACH ROW
  WHEN (OLD.account_email IS DISTINCT FROM NEW.account_email
     OR OLD.restaurant_id IS DISTINCT FROM NEW.restaurant_id)
  EXECUTE FUNCTION public.house_inbox_watch_restarts_for_another_mailbox();

REVOKE ALL ON FUNCTION public.house_inbox_watch_ends_with_its_grant() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.house_inbox_watch_restarts_for_another_mailbox() FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_class WHERE oid = 'public.house_inbox_watches'::regclass AND relrowsecurity) THEN
    RAISE EXCEPTION 'house_inbox_watches must have RLS on';
  END IF;
  IF has_table_privilege('authenticated', 'public.house_inbox_watches', 'SELECT') THEN
    RAISE EXCEPTION 'authenticated must not read house_inbox_watches';
  END IF;
  IF has_function_privilege('anon', 'public.house_inbox_push_seen(text, bigint)', 'EXECUTE') THEN
    RAISE EXCEPTION 'anon must not call house_inbox_push_seen';
  END IF;
END $$;
