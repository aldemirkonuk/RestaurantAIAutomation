-- A person's thread list names a thread with no subject by its first words, and
-- lists a thread the house has only notes on (r114 mail-r113-3; DD-r113-8, DD-r114-10).
--
-- N1. Both thread lists gain `first_words`: when a thread has no subject, the first
--     letter's text (a letter before automatic mail), whitespace folded to one space,
--     at most 80 characters. Read from the same rows the caller may read, so a
--     withheld letter never lends its words. NULL when the thread has a subject.
-- N2. Both lists gain `notes_only`: a thread key the house wrote a live note on
--     (mail_thread_notes, deleted_at IS NULL) for this house and this person that has
--     no letter row the caller can read. Such a row has message_count 0, letter_count 0,
--     no direction, never waiting, and last_at = its newest note. Notes are the house's
--     own words for owners and managers: a caller whose house letters are withheld
--     (staff) never gets a note-only row. The house filter is inside the SQL.
--
-- The return types change, so each function is DROPped and CREATEd, its grants re-applied.
-- Rejected: COALESCE(subject, words) into `subject` (loses the "no subject line" marker);
-- hiding note-only threads (the house loses its own notes); message_count = 0 as the
-- note-only marker (an all-automatic thread also has 0).

DROP FUNCTION public.list_mail_threads(uuid, uuid, boolean, timestamp with time zone, text, integer);
CREATE FUNCTION public.list_mail_threads(
  p_restaurant_id uuid,
  p_provider_id uuid,
  p_withhold_house_letters boolean DEFAULT true,
  p_after_at timestamp with time zone DEFAULT NULL::timestamp with time zone,
  p_after_key text DEFAULT NULL::text,
  p_limit integer DEFAULT 50
) RETURNS TABLE(
  thread_key text,
  subject text,
  message_count bigint,
  letter_count bigint,
  last_at timestamp with time zone,
  last_direction text,
  waiting boolean,
  order_id uuid,
  order_number text,
  first_words text,
  notes_only boolean
)
    LANGUAGE sql STABLE SECURITY INVOKER
    SET search_path = ''
    AS $$
WITH t AS (
    SELECT s.*,
           -- A draft never moves a thread up; a thread holding only a draft
           -- (owner/manager view) sits at the draft's own time.
           COALESCE(s.last_visible_at, s.last_any_at) AS sort_at
    FROM public.mail_thread_states(p_restaurant_id, p_withhold_house_letters, p_provider_id) s
    WHERE p_provider_id IS NOT NULL
      AND s.thread_key IS NOT NULL
),
n AS (
    SELECT nt.thread_key, max(nt.created_at) AS sort_at
    FROM public.mail_thread_notes nt
    WHERE p_withhold_house_letters IS NOT TRUE
      AND p_provider_id IS NOT NULL
      AND nt.restaurant_id = p_restaurant_id
      AND nt.person_key = 'vendor:' || p_provider_id::text
      AND nt.deleted_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM t WHERE t.thread_key = nt.thread_key)
    GROUP BY nt.thread_key
),
u AS (
    SELECT t.thread_key, t.subject, t.message_count, t.letter_count, t.sort_at,
           t.last_direction, t.waiting, t.order_id, t.order_number, false AS notes_only
    FROM t
    UNION ALL
    SELECT n.thread_key, NULL::text, 0::bigint, 0::bigint, n.sort_at,
           NULL::text, false, NULL::uuid, NULL::text, true
    FROM n
),
pg AS (
    SELECT u.*
    FROM u
    WHERE p_after_at IS NULL
       OR u.sort_at < p_after_at
       OR (u.sort_at = p_after_at AND (u.thread_key COLLATE "C") > (p_after_key COLLATE "C"))
    ORDER BY u.sort_at DESC, u.thread_key COLLATE "C" ASC
    LIMIT greatest(1, least(COALESCE(p_limit, 50), 500))
),
fw AS (
    SELECT DISTINCT ON (l.thread_key) l.thread_key,
           left(btrim(regexp_replace(l.message_text, '[[:space:]]+', ' ', 'g')), 80) AS words
    FROM public.mail_letter_rows(p_restaurant_id, p_withhold_house_letters, p_provider_id) l
    WHERE p_provider_id IS NOT NULL
      AND l.thread_key IN (SELECT pg.thread_key FROM pg WHERE pg.subject IS NULL AND NOT pg.notes_only)
      AND btrim(COALESCE(l.message_text, '')) <> ''
    ORDER BY l.thread_key, l.automatic ASC, l.at ASC, l.id ASC
)
SELECT pg.thread_key, pg.subject, pg.message_count, pg.letter_count, pg.sort_at AS last_at,
       pg.last_direction, pg.waiting, pg.order_id, pg.order_number,
       fw.words, pg.notes_only
FROM pg
LEFT JOIN fw ON fw.thread_key = pg.thread_key
ORDER BY pg.sort_at DESC, pg.thread_key COLLATE "C" ASC;
$$;

COMMENT ON FUNCTION public.list_mail_threads(uuid, uuid, boolean, timestamp with time zone, text, integer) IS
  'One page of one vendor''s threads in a house, newest first, keyset-paged by '
  '(last_at desc, thread_key). first_words names a subject-less thread; notes_only rows '
  'are the house''s noted keys with no letter, for owners and managers only. '
  '(a_thread_list_shows_first_words_and_note_only_threads)';

DROP FUNCTION public.list_mail_threads_other(uuid, text, text, boolean, timestamp with time zone, text, integer);
CREATE FUNCTION public.list_mail_threads_other(
  p_restaurant_id uuid,
  p_kind text,
  p_address text,
  p_withhold_house_letters boolean DEFAULT true,
  p_after_at timestamp with time zone DEFAULT NULL::timestamp with time zone,
  p_after_key text DEFAULT NULL::text,
  p_limit integer DEFAULT 50
) RETURNS TABLE(
  thread_key text,
  subject text,
  message_count bigint,
  letter_count bigint,
  last_at timestamp with time zone,
  last_direction text,
  waiting boolean,
  order_id uuid,
  order_number text,
  first_words text,
  notes_only boolean
)
    LANGUAGE sql STABLE SECURITY INVOKER
    SET search_path = ''
    AS $$
WITH t AS (
    SELECT o.thread_key, count(*) FILTER (WHERE NOT o.automatic) AS n,
           count(*) FILTER (WHERE NOT o.automatic) AS letters,
           -- The newest letter that is a letter; the newest of all only when every row is automatic.
           -- Sent or received only (an unsent reply is not the thread's last word); a thread with none
           -- falls back to every row, so it still has a time.
           COALESCE((array_agg(o.at ORDER BY o.automatic ASC, o.at DESC, o.id DESC) FILTER (WHERE o.visible))[1],
                    (array_agg(o.at ORDER BY o.automatic ASC, o.at DESC, o.id DESC))[1]) AS last_at,
           COALESCE((array_agg(o.dir ORDER BY o.automatic ASC, o.at DESC, o.id DESC) FILTER (WHERE o.visible))[1],
                    (array_agg(o.dir ORDER BY o.automatic ASC, o.at DESC, o.id DESC))[1]) AS dir,
           (array_agg(o.subject ORDER BY o.at ASC, o.id ASC)
              FILTER (WHERE o.subject IS NOT NULL))[1] AS subject
    FROM public.mail_other_rows(p_restaurant_id, p_withhold_house_letters, p_kind, p_address) o
    WHERE o.thread_key IS NOT NULL
    GROUP BY o.thread_key
),
nn AS (
    SELECT nt.thread_key, max(nt.created_at) AS last_at
    FROM public.mail_thread_notes nt
    WHERE p_withhold_house_letters IS NOT TRUE
      AND p_kind IN ('team', 'guest')
      AND nt.restaurant_id = p_restaurant_id
      AND nt.person_key = p_kind || ':' || p_address
      AND nt.deleted_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM t WHERE t.thread_key = nt.thread_key)
    GROUP BY nt.thread_key
),
u AS (
    SELECT t.thread_key, t.subject, t.n, t.letters, t.last_at, t.dir, false AS notes_only FROM t
    UNION ALL
    SELECT nn.thread_key, NULL::text, 0::bigint, 0::bigint, nn.last_at, NULL::text, true FROM nn
),
pg AS (
    SELECT u.*
    FROM u
    WHERE p_after_at IS NULL
       OR u.last_at < p_after_at
       OR (u.last_at = p_after_at AND (u.thread_key COLLATE "C") > (p_after_key COLLATE "C"))
    ORDER BY u.last_at DESC, u.thread_key COLLATE "C" ASC
    LIMIT greatest(1, least(COALESCE(p_limit, 50), 500))
),
fw AS (
    SELECT DISTINCT ON (o.thread_key) o.thread_key,
           left(btrim(regexp_replace(o.message_text, '[[:space:]]+', ' ', 'g')), 80) AS words
    FROM public.mail_other_rows(p_restaurant_id, p_withhold_house_letters, p_kind, p_address) o
    WHERE o.thread_key IN (SELECT pg.thread_key FROM pg WHERE pg.subject IS NULL AND NOT pg.notes_only)
      AND btrim(COALESCE(o.message_text, '')) <> ''
    ORDER BY o.thread_key, o.automatic ASC, o.at ASC, o.id ASC
)
SELECT pg.thread_key, pg.subject, pg.n, pg.letters, pg.last_at, pg.dir, false, NULL::uuid, NULL::text,
       fw.words, pg.notes_only
FROM pg
LEFT JOIN fw ON fw.thread_key = pg.thread_key
ORDER BY pg.last_at DESC, pg.thread_key COLLATE "C" ASC;
$$;

COMMENT ON FUNCTION public.list_mail_threads_other(uuid, text, text, boolean, timestamp with time zone, text, integer) IS
  'One page of one team member''s or guest''s threads in a house, newest first, keyset-paged '
  'by (last_at desc, thread_key). first_words names a subject-less thread; notes_only rows are '
  'the house''s noted keys with no letter, never for a withheld caller. '
  '(a_thread_list_shows_first_words_and_note_only_threads)';

REVOKE ALL ON FUNCTION public.list_mail_threads(uuid, uuid, boolean, timestamp with time zone, text, integer)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.list_mail_threads_other(uuid, text, text, boolean, timestamp with time zone, text, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.list_mail_threads(uuid, uuid, boolean, timestamp with time zone, text, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.list_mail_threads_other(uuid, text, text, boolean, timestamp with time zone, text, integer) TO service_role;
