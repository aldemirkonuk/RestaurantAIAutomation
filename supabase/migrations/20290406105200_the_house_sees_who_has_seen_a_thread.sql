-- Who in the house has seen a thread (r112 mail-gap g2).
--
-- WHY
-- ---
-- mail_thread_seen keeps, per person of the house, the newest letter of each
-- thread they were shown (mail_remembers_what_each_person_has_seen, keyed by
-- person_key since what_each_person_has_seen_is_kept_for_every_kind). Its only
-- reader was the caller's own marks, so a manager could not tell whether the
-- owner had already read the vendor's letter; a second blind reply was caught
-- only at Send (r110 g2).
--
-- WHAT
-- ----
-- mail_thread_seen_by returns every mark on one thread of one person in one
-- house: (user_id, seen_through, seen_at). seen_through is the newest letter
-- they were shown (it says whether their mark is current); seen_at is when they
-- were last shown the thread (mail_thread_mark_seen sets updated_at = now() on
-- every mark), the time the line prints. Printing seen_through printed the
-- newest letter's date as if it were when they saw it (B5 post-sync walk). It filters nothing by role: the gateway keeps
-- only current owners and managers (live membership), drops the viewer, and
-- answers staff viewers with nothing. Staff marks are never shown to anyone,
-- the session's call: the job is to stop double handling, and a staff member's
-- read times would be monitoring, not mail.
--
-- Rejected: live presence ("reading now"), which needs heartbeats; read
-- receipts to the vendor (a tracking pixel, never).
--
-- ACCESS: service_role only, as every Mail function (check_mail_function_grants.py).

CREATE FUNCTION public.mail_thread_seen_by(
  p_restaurant_id uuid,
  p_person_key text,
  p_thread_key text
) RETURNS TABLE(user_id uuid, seen_through timestamp with time zone, seen_at timestamp with time zone)
    LANGUAGE sql STABLE SECURITY INVOKER
    SET search_path = ''
    AS $$
SELECT m.user_id, m.seen_through, m.updated_at AS seen_at
FROM public.mail_thread_seen m
WHERE m.restaurant_id = p_restaurant_id
  AND m.person_key = lower(btrim(COALESCE(p_person_key, '')))
  AND m.thread_key = p_thread_key
ORDER BY m.seen_through DESC, m.user_id;
$$;

COMMENT ON FUNCTION public.mail_thread_seen_by(uuid, text, text) IS
  'Every person''s mark on one thread of one person (vendor, team or guest key) in one house: '
  'who, through which letter and when they were last shown it. The gateway keeps current owners and managers only. '
  '(the_house_sees_who_has_seen_a_thread, r112 mail-gap g2)';

REVOKE ALL ON FUNCTION public.mail_thread_seen_by(uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mail_thread_seen_by(uuid, text, text) TO service_role;
