-- What each person has seen is kept for every kind of person (r111 mail-gap g4).
--
-- WHY
-- ---
-- mail_thread_seen (mail_remembers_what_each_person_has_seen) was keyed on
-- provider_id NOT NULL, from the days when Mail stored vendors only. Team and
-- guest people now have rows (list_mail_people, kind <> 'vendor', provider_id
-- NULL). The gateway asked mail_seen_through_by_person for every page row whose
-- newest letter came in, so a team or guest row put the string 'null' into the
-- uuid[] argument. The call failed, the read reported "unknown", and EVERY row on
-- that page, vendors included, lost its New mark. Opening a team or guest thread
-- posted a mark the gateway refused with 400, so those threads could never read
-- as seen either.
--
-- WHAT
-- ----
-- The row is keyed by person_key, the same key the Mail list draws:
--   vendor:<provider uuid> | team:<address> | guest:<address>
-- provider_id stays, filled for a vendor row only (the two must agree). Both
-- functions are rewritten on person_key and the old signatures are dropped, so
-- no caller can reach the vendor-only shape by accident.
--
-- The session's call (2026-11-07 /goal): widen the one table rather than add a
-- second one for non-vendors, so one rule decides "New" for every kind.
-- Rejected: a sibling table for team and guest marks (two rules to keep in step),
-- and only filtering provider_id IS NOT NULL before the call (the vendors keep
-- their marks, but a team or guest thread could still never be marked seen).
--
-- A team or guest thread's newest letter is worked out the way the thread list
-- shows it (list_mail_threads_other: the newest sent or received letter, a
-- machine's reply last), so a thread marked through its newest letter reads as
-- seen. mail_other_rows is read with withholding off: the gateway refuses a team
-- or guest mark to a caller whose house letters are withheld, and the house and
-- the person always come from the token.
--
-- ACCESS: unchanged. Table and functions are for service_role only.

ALTER TABLE public.mail_thread_seen ADD COLUMN IF NOT EXISTS person_key text;

UPDATE public.mail_thread_seen
   SET person_key = 'vendor:' || provider_id::text
 WHERE person_key IS NULL;

ALTER TABLE public.mail_thread_seen ALTER COLUMN person_key SET NOT NULL;
ALTER TABLE public.mail_thread_seen DROP CONSTRAINT IF EXISTS mail_thread_seen_pkey;
ALTER TABLE public.mail_thread_seen ALTER COLUMN provider_id DROP NOT NULL;
ALTER TABLE public.mail_thread_seen
  ADD CONSTRAINT mail_thread_seen_pkey PRIMARY KEY (user_id, restaurant_id, person_key, thread_key);

ALTER TABLE public.mail_thread_seen DROP CONSTRAINT IF EXISTS mail_thread_seen_person_key_shape;
ALTER TABLE public.mail_thread_seen
  ADD CONSTRAINT mail_thread_seen_person_key_shape CHECK (
    char_length(person_key) <= 330
    AND (
      (person_key ~ '^vendor:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        AND provider_id IS NOT NULL
        AND person_key = 'vendor:' || provider_id::text)
      OR (person_key ~ '^(team|guest):[^[:space:]:@]+@[^[:space:]:@]+$'
        AND provider_id IS NULL)
    )
  );

COMMENT ON COLUMN public.mail_thread_seen.person_key IS
  'The person as the Mail list keys them: vendor:<provider uuid>, team:<address> or guest:<address>, '
  'lower-cased. provider_id is filled for a vendor only and always agrees. '
  '(what_each_person_has_seen_is_kept_for_every_kind)';


DROP FUNCTION IF EXISTS public.mail_thread_mark_seen(uuid, uuid, uuid, text, timestamp with time zone);
DROP FUNCTION IF EXISTS public.mail_seen_through_by_person(uuid, uuid, uuid[]);

-- A person was shown a thread through the letter at p_through. Returns the time
-- now kept (never earlier than one kept before), or NULL when the key names no
-- one, or the thread has no letter between this house and that person.
CREATE FUNCTION public.mail_thread_mark_seen(
  p_restaurant_id uuid,
  p_user_id uuid,
  p_person_key text,
  p_thread_key text,
  p_through timestamp with time zone
) RETURNS timestamp with time zone
    LANGUAGE plpgsql VOLATILE SECURITY INVOKER
    SET search_path = ''
    AS $$
DECLARE
  v_key text := lower(btrim(COALESCE(p_person_key, '')));
  v_kind text;
  v_rest text;
  v_provider uuid;
  v_last timestamp with time zone;
  v_kept timestamp with time zone;
BEGIN
  IF p_through IS NULL OR p_user_id IS NULL OR p_thread_key IS NULL THEN
    RETURN NULL;
  END IF;
  v_kind := split_part(v_key, ':', 1);
  v_rest := substr(v_key, char_length(v_kind) + 2);
  IF v_kind = 'vendor'
     AND v_rest ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    v_provider := v_rest::uuid;
    -- Drafts, queued and refused letters are not letters here, as in the list.
    SELECT s.last_visible_at
      INTO v_last
      FROM public.mail_thread_states(p_restaurant_id, true, v_provider) s
     WHERE s.thread_key = p_thread_key;
  ELSIF v_kind IN ('team', 'guest')
     AND v_rest ~ '^[^[:space:]:@]+@[^[:space:]:@]+$' THEN
    -- list_mail_threads_other's last_at for this one thread.
    SELECT COALESCE(
             (array_agg(o.at ORDER BY o.automatic ASC, o.at DESC, o.id DESC) FILTER (WHERE o.visible))[1],
             (array_agg(o.at ORDER BY o.automatic ASC, o.at DESC, o.id DESC))[1])
      INTO v_last
      FROM public.mail_other_rows(p_restaurant_id, false, v_kind, v_rest) o
     WHERE o.thread_key = p_thread_key;
  ELSE
    RETURN NULL;
  END IF;
  IF v_last IS NULL THEN
    RETURN NULL;
  END IF;
  INSERT INTO public.mail_thread_seen AS m
         (user_id, restaurant_id, person_key, provider_id, thread_key, seen_through)
  VALUES (p_user_id, p_restaurant_id, v_key, v_provider, p_thread_key,
          least(p_through, v_last))
  ON CONFLICT (user_id, restaurant_id, person_key, thread_key) DO UPDATE
     SET seen_through = greatest(m.seen_through, EXCLUDED.seen_through),
         updated_at = now()
  RETURNING m.seen_through INTO v_kept;
  RETURN v_kept;
END;
$$;

COMMENT ON FUNCTION public.mail_thread_mark_seen(uuid, uuid, text, text, timestamp with time zone) IS
  'Keeps the newest letter of one thread a person was shown, for a vendor, team or guest person: '
  'the smaller of p_through and the thread''s newest letter, never earlier than a time kept before. '
  'NULL for a key that names no one or a thread with no letter. '
  '(what_each_person_has_seen_is_kept_for_every_kind)';


-- Per person key, the latest seen_through over that person's threads, for one
-- reader in one house. One row per person however many threads they have.
CREATE FUNCTION public.mail_seen_through_by_person(
  p_restaurant_id uuid,
  p_user_id uuid,
  p_person_keys text[]
) RETURNS TABLE(person_key text, seen_through timestamp with time zone)
    LANGUAGE sql STABLE SECURITY INVOKER
    SET search_path = ''
    AS $$
SELECT m.person_key, max(m.seen_through) AS seen_through
FROM public.mail_thread_seen m
WHERE m.restaurant_id = p_restaurant_id
  AND m.user_id = p_user_id
  AND m.person_key = ANY (p_person_keys)
GROUP BY m.person_key;
$$;

COMMENT ON FUNCTION public.mail_seen_through_by_person(uuid, uuid, text[]) IS
  'For one reader in one house, the latest seen_through over each named person''s threads '
  '(vendor, team or guest key). (what_each_person_has_seen_is_kept_for_every_kind)';

REVOKE ALL ON FUNCTION public.mail_thread_mark_seen(uuid, uuid, text, text, timestamp with time zone)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mail_seen_through_by_person(uuid, uuid, text[])
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mail_thread_mark_seen(uuid, uuid, text, text, timestamp with time zone)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.mail_seen_through_by_person(uuid, uuid, text[])
  TO service_role;
