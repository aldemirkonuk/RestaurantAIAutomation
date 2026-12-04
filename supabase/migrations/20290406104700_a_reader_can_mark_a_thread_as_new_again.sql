-- A reader can mark a thread as new again (r111 mail-gap g5).
--
-- WHY
-- ---
-- A thread is marked seen when it is shown, and mail_thread_mark_seen only ever
-- moves a mark forward (greatest(...)). So a reader who opened a letter they
-- cannot answer yet had no way to keep it as a reminder: it read as seen for
-- good. Gmail's "Mark as unread" and Superhuman's "Mark unread" are the shape.
--
-- WHAT
-- ----
-- mail_thread_mark_unseen(restaurant, user, person_key, thread_key) sets the
-- caller's own mark for one thread to just before the thread's newest inbound
-- letter, so the same rule that draws the New chip (the newest letter came in
-- and is later than the mark) draws it again. It is the one place a mark moves
-- BACK. It writes the row of (p_user_id, p_restaurant_id, person_key,
-- thread_key) only, so another reader's mark is never touched, and the house and
-- the reader come from the token, never the request.
--
-- "Just before" is one MILLISECOND, not one microsecond: the gateway reads both
-- times with Date.parse, which keeps milliseconds. A mark one microsecond early
-- parses to the same instant as the letter, so the thread would not read as new.
--
-- A thread with no inbound letter (only ours, or only drafts) has nothing to
-- come back to: the function returns NULL and writes nothing. Drafts, queued and
-- refused letters and second copies are not letters here (visible says so), as in the list.
--
-- Rejected: moving seen_through back inside mail_thread_mark_seen (the web marks
-- on every render; a mark that can go back would undo itself), and deleting the
-- row (then a thread never opened and a thread kept as new are the same thing,
-- and the older letters of the thread read as new too).
--
-- ACCESS: service_role only, SECURITY INVOKER, as every Mail function.

CREATE FUNCTION public.mail_thread_mark_unseen(
  p_restaurant_id uuid,
  p_user_id uuid,
  p_person_key text,
  p_thread_key text
) RETURNS timestamp with time zone
    LANGUAGE plpgsql VOLATILE SECURITY INVOKER
    SET search_path = ''
    AS $$
DECLARE
  v_key text := lower(btrim(COALESCE(p_person_key, '')));
  v_kind text;
  v_rest text;
  v_provider uuid;
  v_in timestamp with time zone;
  v_kept timestamp with time zone;
BEGIN
  IF p_user_id IS NULL OR p_thread_key IS NULL THEN
    RETURN NULL;
  END IF;
  v_kind := split_part(v_key, ':', 1);
  v_rest := substr(v_key, char_length(v_kind) + 2);
  IF v_kind = 'vendor'
     AND v_rest ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    v_provider := v_rest::uuid;
    SELECT max(l.at)
      INTO v_in
      FROM public.mail_letter_rows(p_restaurant_id, true, v_provider) l
     WHERE l.thread_key = p_thread_key
       AND l.dir = 'inbound'
       AND l.visible;
  ELSIF v_kind IN ('team', 'guest')
     AND v_rest ~ '^[^[:space:]:@]+@[^[:space:]:@]+$' THEN
    SELECT max(o.at)
      INTO v_in
      FROM public.mail_other_rows(p_restaurant_id, false, v_kind, v_rest) o
     WHERE o.thread_key = p_thread_key
       AND o.dir = 'inbound'
       AND o.visible;
  ELSE
    RETURN NULL;
  END IF;
  IF v_in IS NULL THEN
    RETURN NULL;
  END IF;
  INSERT INTO public.mail_thread_seen AS m
         (user_id, restaurant_id, person_key, provider_id, thread_key, seen_through)
  VALUES (p_user_id, p_restaurant_id, v_key, v_provider, p_thread_key,
          v_in - interval '1 millisecond')
  ON CONFLICT (user_id, restaurant_id, person_key, thread_key) DO UPDATE
     SET seen_through = EXCLUDED.seen_through,
         updated_at = now()
  RETURNING m.seen_through INTO v_kept;
  RETURN v_kept;
END;
$$;

COMMENT ON FUNCTION public.mail_thread_mark_unseen(uuid, uuid, text, text) IS
  'Marks one thread as new again for one reader: their mark goes to one millisecond before the '
  'thread''s newest inbound letter (the one place a mark moves back). Only that reader''s row is '
  'written. NULL for a key that names no one or a thread with no inbound letter. '
  '(a_reader_can_mark_a_thread_as_new_again)';

REVOKE ALL ON FUNCTION public.mail_thread_mark_unseen(uuid, uuid, text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mail_thread_mark_unseen(uuid, uuid, text, text)
  TO service_role;
