-- A search lands on the words it found (r114 mail-gap g1).
--
-- WHY
-- ---
-- The people list finds a person by the words of any letter and quotes the
-- line (mail_hit_line, r109 g5), but opening that person dropped the search:
-- GET /mail/threads took only with/after/limit, so a vendor with 40 threads
-- left the reader to find again by hand which thread held the words.
--
-- WHAT
-- ----
-- mail_thread_hit_keys names every thread of one person (a vendor by id, or a
-- team or guest person by kind and address) that holds the search, read
-- through the same doors the list reads: mail_letter_rows for a vendor (the
-- house's withholding, copies and drafts out) and mail_other_rows for the
-- other kinds. A caller whose house letters are withheld (staff) is matched
-- only on what came in, exactly as mail_hit_line quotes them, and never reads
-- the other kinds at all. Automatic mail (bounces, auto-replies) is not a hit,
-- as it is never quoted.
--
-- Session's calls (founder delegated 2026-11-07):
-- - A separate function, not a p_query argument on list_mail_threads. That
--   function's argument list is a signature: adding one means DROP + CREATE,
--   new grants, and every caller changed, while the pages it returns are
--   ordered by time with a (last_at, key) cursor that a hit-first order would
--   break. The gateway marks the page's rows from this set instead.
-- - All the person's hit keys come back as ONE jsonb value, so the web can
--   say "3 threads have the words" and read on until each is on the page,
--   and the PostgREST 1000-row cap never cuts the set.
-- - SECURITY INVOKER, EXECUTE for service_role only: the house is
--   caller-supplied (check_mail_function_grants.py).

CREATE FUNCTION public.mail_thread_hit_keys(
  p_restaurant_id uuid,
  p_withhold_house_letters boolean,
  p_provider_id uuid,
  p_kind text,
  p_address text,
  p_query text
) RETURNS jsonb
    LANGUAGE sql STABLE SECURITY INVOKER
    SET search_path = ''
    AS $$
WITH q AS (
    SELECT public.mail_search_pattern(NULLIF(btrim(COALESCE(p_query, '')), '')) AS pat
),
vendor_hits AS (
    SELECT DISTINCT l.thread_key
    FROM q
    CROSS JOIN LATERAL public.mail_letter_rows(p_restaurant_id, p_withhold_house_letters, p_provider_id) l
    WHERE p_provider_id IS NOT NULL
      AND q.pat IS NOT NULL
      AND l.provider_id = p_provider_id
      AND l.visible
      AND NOT l.duplicate
      AND NOT l.automatic
      -- staff are matched only on what came in (as mail_hit_line quotes them)
      AND (p_withhold_house_letters IS NOT TRUE OR l.dir = 'inbound')
      AND l.message_text ~* q.pat
),
other_hits AS (
    SELECT DISTINCT o.thread_key
    FROM q
    CROSS JOIN LATERAL public.mail_other_rows(p_restaurant_id, p_withhold_house_letters, p_kind, p_address) o
    WHERE p_provider_id IS NULL
      AND p_kind IS NOT NULL
      AND p_address IS NOT NULL
      AND q.pat IS NOT NULL
      -- team and guest mail is the house's own: never for a withheld reader
      AND p_withhold_house_letters IS NOT TRUE
      AND o.visible
      AND NOT o.automatic
      AND o.message_text ~* q.pat
)
SELECT COALESCE(jsonb_agg(k.thread_key ORDER BY k.thread_key), '[]'::jsonb)
FROM (SELECT thread_key FROM vendor_hits UNION SELECT thread_key FROM other_hits) k
WHERE k.thread_key IS NOT NULL;
$$;

COMMENT ON FUNCTION public.mail_thread_hit_keys(uuid, boolean, uuid, text, text, text) IS
  'Every thread key of one Mail person (vendor by id, or team/guest by kind and address) whose '
  'letters hold the search, read through mail_letter_rows / mail_other_rows with the caller''s '
  'withholding (withheld readers match only inbound letters, never other kinds). One jsonb array. '
  '(a_mail_search_names_the_threads_that_hold_the_words, r114 mail-gap g1)';

REVOKE ALL ON FUNCTION public.mail_thread_hit_keys(uuid, boolean, uuid, text, text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mail_thread_hit_keys(uuid, boolean, uuid, text, text, text)
  TO service_role;
