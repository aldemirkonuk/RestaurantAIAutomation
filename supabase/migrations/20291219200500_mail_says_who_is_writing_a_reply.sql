-- "Mia is writing a reply" on a Mail thread (r114 mail-gap g3).
--
-- WHY
-- ---
-- The house learned of a colleague's reply only at send (409 NEWER_IN_THREAD)
-- or when someone took the thread (hold). Two managers could both write a
-- full answer to the same vendor before either sent.
--
-- WHAT
-- ----
-- While a reply composer is open on a thread, the gateway beats every 20 s
-- (mail_thread_writing_beat); closing or sending ends it
-- (mail_thread_writing_stop). mail_thread_writers_now names the others whose
-- last beat is under 45 s old. A warning, never a lock: nothing here refuses
-- a send. Each beat also clears the house's rows older than an hour, so the
-- table holds only the last hour of one house's composers.
--
-- A Mail thread is (person, key): one gm: or mid: key sent to two vendors is
-- two threads, so a writer is keyed by the person too (the key alone told Ali,
-- on vendor B's thread, that Mia was writing on vendor A's).
--
-- Session's calls (founder delegated 2026-11-07):
-- - A polled table, not Supabase Realtime presence: the app runs no live
--   channel for mail and a second one for one line is not worth it; 20 s
--   beats and a 15 s read say it within ~35 s at worst.
-- - `since` is when this sitting began: a beat after more than 45 s of
--   silence starts a new sitting. The draft text is never shared.
-- - SECURITY INVOKER, EXECUTE for service_role only: the house and the person
--   are the token's, passed by the gateway (check_mail_function_grants.py).

CREATE TABLE public.mail_thread_writers (
  restaurant_id uuid NOT NULL REFERENCES public.restaurants(id) ON DELETE CASCADE,
  thread_key text NOT NULL,
  -- The person the thread is with, as the Mail list keys it: vendor:<uuid> or team|guest:<address>.
  person_key text NOT NULL,
  -- public.users.id from the token; no foreign key, as for the no-reply marks.
  user_id uuid NOT NULL,
  since timestamptz NOT NULL DEFAULT now(),
  at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (restaurant_id, thread_key, person_key, user_id)
);
COMMENT ON TABLE public.mail_thread_writers IS
  'Who has a reply composer open on a Mail thread, by heartbeat (r114 mail-gap g3). Written only '
  'through mail_thread_writing_beat / _stop; read through mail_thread_writers_now.';
ALTER TABLE public.mail_thread_writers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.mail_thread_writers FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.mail_thread_writers TO service_role;

CREATE FUNCTION public.mail_thread_writing_beat(
  p_restaurant_id uuid,
  p_thread_key text,
  p_person_key text,
  p_user_id uuid
) RETURNS timestamptz
    LANGUAGE plpgsql VOLATILE SECURITY INVOKER
    SET search_path = ''
    AS $$
DECLARE
  v_since timestamptz;
BEGIN
  IF p_restaurant_id IS NULL OR p_user_id IS NULL OR NULLIF(btrim(COALESCE(p_thread_key, '')), '') IS NULL
     OR NULLIF(btrim(COALESCE(p_person_key, '')), '') IS NULL THEN
    RAISE EXCEPTION 'name the house, the thread, the person it is with and the writer' USING ERRCODE = '22023';
  END IF;
  DELETE FROM public.mail_thread_writers w
  WHERE w.restaurant_id = p_restaurant_id
    AND w.at < now() - interval '1 hour';
  INSERT INTO public.mail_thread_writers AS w (restaurant_id, thread_key, person_key, user_id, since, at)
  VALUES (p_restaurant_id, p_thread_key, p_person_key, p_user_id, now(), now())
  ON CONFLICT (restaurant_id, thread_key, person_key, user_id) DO UPDATE
    SET since = CASE WHEN w.at < now() - interval '45 seconds' THEN now() ELSE w.since END,
        at = now()
  RETURNING w.since INTO v_since;
  RETURN v_since;
END
$$;

CREATE FUNCTION public.mail_thread_writing_stop(
  p_restaurant_id uuid,
  p_thread_key text,
  p_person_key text,
  p_user_id uuid
) RETURNS boolean
    LANGUAGE sql VOLATILE SECURITY INVOKER
    SET search_path = ''
    AS $$
WITH gone AS (
  DELETE FROM public.mail_thread_writers w
  WHERE w.restaurant_id = p_restaurant_id
    AND w.thread_key = p_thread_key
    AND w.person_key = p_person_key
    AND w.user_id = p_user_id
  RETURNING 1
)
SELECT EXISTS (SELECT 1 FROM gone);
$$;

-- The others writing on a thread now: a beat under 45 s old, never the reader.
CREATE FUNCTION public.mail_thread_writers_now(
  p_restaurant_id uuid,
  p_thread_key text,
  p_person_key text,
  p_user_id uuid
) RETURNS TABLE(user_id uuid, since timestamptz, at timestamptz)
    LANGUAGE sql STABLE SECURITY INVOKER
    SET search_path = ''
    AS $$
SELECT w.user_id, w.since, w.at
FROM public.mail_thread_writers w
WHERE w.restaurant_id = p_restaurant_id
  AND w.thread_key = p_thread_key
  AND w.person_key = p_person_key
  AND w.user_id IS DISTINCT FROM p_user_id
  AND w.at > now() - interval '45 seconds'
ORDER BY w.since ASC, w.user_id ASC;
$$;

REVOKE ALL ON FUNCTION public.mail_thread_writing_beat(uuid, text, text, uuid),
  public.mail_thread_writing_stop(uuid, text, text, uuid),
  public.mail_thread_writers_now(uuid, text, text, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mail_thread_writing_beat(uuid, text, text, uuid),
  public.mail_thread_writing_stop(uuid, text, text, uuid),
  public.mail_thread_writers_now(uuid, text, text, uuid)
  TO service_role;
