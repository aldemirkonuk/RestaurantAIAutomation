-- A thread keeps its notes, its holder and its Not now when its key moves.
--
-- Until one_conversation_is_one_thread, a letter's thread_key was written once,
-- at insert, and never changed. The house's own rows about a thread are keyed
-- by that text, per house:
--   mail_thread_notes    (id; restaurant_id, thread_key)          the house's notes
--   mail_thread_holders  (restaurant_id, person_key, thread_key)  who has it
--   mail_thread_snoozes  (restaurant_id, provider_id, thread_key) Not now
-- one_conversation_is_one_thread and a_reply_joins_its_letters_thread now move
-- keys in two places: mail_threads_rejoin() writes one key on letters split
-- across several, and the thread-key trigger moves a letter to its Gmail
-- thread's key when the send gives it one (every new thread the house starts,
-- and a Send at letter that waited queued until its time). Each move left the
-- rows above under a key no letter carries: the notes vanished from the
-- thread, its holder was lost and a thread put off with Not now came back.
--
-- This trigger follows the letters. After a letter's key changes, when no
-- letter of the same house is left under the old key, the house's rows under
-- the old key move to the new one:
--   notes    all move (each has its own id; a joined thread shows both sets);
--   holders  one per person and thread: if both keys hold one for a person,
--            the newer hold stays (a_refiled_guest_keeps_who_has_its_threads
--            keeps the newer the same way; a tie keeps the one already there);
--   Not now  one per provider and thread: if both keys carry one, the one that
--            ends sooner stays, so a joined thread comes back no later than
--            either half would have. A letter in after it was set still ends
--            it (mail_thread_snooze_state), wherever the letter came from.
-- While another letter of the house stays under the old key, that thread still
-- shows, so its rows stay with it.
--
-- AFTER UPDATE, not AFTER UPDATE OF thread_key: the send's UPDATE names only
-- the Gmail columns, and the key is changed by the BEFORE trigger, which an
-- OF-column trigger does not see. The WHEN reads the row as stored.
--
-- mail_thread_seen is not moved: the_mail_list_is_read_by_person accepts that
-- a joined thread reads as new once, which shows a letter rather than hides it.
--
-- The run of mail_threads_rejoin() over the rows already stored moved here from
-- one_conversation_is_one_thread, so it runs with this trigger in place.
--
-- Not done here: two letters, the last two under one key, moved at the same
-- moment by two writers can each still see the other under the old key, and
-- leave the rows there. Running mail_threads_rejoin() does not bring them back.

CREATE OR REPLACE FUNCTION public.mail_thread_rows_follow_key()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_house uuid := NEW.restaurant_id;
  v_from  text := OLD.thread_key;
  v_to    text := NEW.thread_key;
BEGIN
  -- A letter moved to another house carries nothing of the old house's.
  IF OLD.restaurant_id IS DISTINCT FROM NEW.restaurant_id THEN
    RETURN NULL;
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.procurement_conversations c
    WHERE c.restaurant_id = v_house AND c.thread_key = v_from
  ) THEN
    RETURN NULL;
  END IF;

  UPDATE public.mail_thread_notes
  SET thread_key = v_to
  WHERE restaurant_id = v_house AND thread_key = v_from;

  DELETE FROM public.mail_thread_holders t
  USING public.mail_thread_holders f
  WHERE t.restaurant_id = v_house AND f.restaurant_id = v_house
    AND t.thread_key = v_to AND f.thread_key = v_from
    AND t.person_key = f.person_key
    AND f.held_at > t.held_at;
  DELETE FROM public.mail_thread_holders f
  USING public.mail_thread_holders t
  WHERE t.restaurant_id = v_house AND f.restaurant_id = v_house
    AND t.thread_key = v_to AND f.thread_key = v_from
    AND t.person_key = f.person_key;
  UPDATE public.mail_thread_holders
  SET thread_key = v_to
  WHERE restaurant_id = v_house AND thread_key = v_from;

  DELETE FROM public.mail_thread_snoozes t
  USING public.mail_thread_snoozes f
  WHERE t.restaurant_id = v_house AND f.restaurant_id = v_house
    AND t.thread_key = v_to AND f.thread_key = v_from
    AND t.provider_id = f.provider_id
    AND f.until < t.until;
  DELETE FROM public.mail_thread_snoozes f
  USING public.mail_thread_snoozes t
  WHERE t.restaurant_id = v_house AND f.restaurant_id = v_house
    AND t.thread_key = v_to AND f.thread_key = v_from
    AND t.provider_id = f.provider_id;
  UPDATE public.mail_thread_snoozes
  SET thread_key = v_to
  WHERE restaurant_id = v_house AND thread_key = v_from;

  RETURN NULL;
END;
$$;

COMMENT ON FUNCTION public.mail_thread_rows_follow_key() IS
  'After a letter''s thread_key moves and no letter of its house is left under the old key, the house''s notes, holders and Not now rows under the old key move to the new one (a_thread_keeps_its_notes_when_its_key_moves).';

DROP TRIGGER IF EXISTS trg_mail_thread_rows_follow_key ON public.procurement_conversations;
CREATE TRIGGER trg_mail_thread_rows_follow_key
  AFTER UPDATE ON public.procurement_conversations
  FOR EACH ROW
  WHEN (OLD.thread_key IS DISTINCT FROM NEW.thread_key
        AND NULLIF(btrim(COALESCE(OLD.thread_key, '')), '') IS NOT NULL
        AND NULLIF(btrim(COALESCE(NEW.thread_key, '')), '') IS NOT NULL)
  EXECUTE FUNCTION public.mail_thread_rows_follow_key();

DO $$
DECLARE r record;
BEGIN
  SELECT * INTO r FROM public.mail_threads_rejoin();
  RAISE NOTICE 'a_thread_keeps_its_notes_when_its_key_moves: % letter(s) rekeyed, % thread(s) joined',
    r.letters_rekeyed, r.threads_joined;
END
$$;
