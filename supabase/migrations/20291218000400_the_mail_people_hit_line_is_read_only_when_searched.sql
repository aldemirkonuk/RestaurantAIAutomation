-- The Mail people list asks for a search hit's words only when there is a search (r113 mail-r113-4,
-- DD-r112-15).
--
-- Measured on fixlane-pg (PG 17.6; the local Supabase image also runs with jit = on) at origin/main
-- b13c9091d with sw-walk/r112/mail-fix-bench/seed.sql (40 vendors x 300 letters, 12,000 rows; work_mem
-- 4MB): list_mail_people took 876-2,256 ms while list_mail_vendors, which it wraps, took 255 ms.
--
-- The cause is JIT, not work. Under the generic plan a SQL function runs, the hit-line LEFT JOIN LATERAL
-- (a mail_letter_rows Function Scan per page row, estimated at 1,000 rows each) put the plan's estimated
-- cost at 623,716, past jit_inline_above_cost and jit_optimize_above_cost (500,000). EXPLAIN of the
-- prepared body: "JIT: Functions: 108 ... Total 1334.741 ms" of 1,789 ms, while the lateral itself was
-- never executed (its one-time filter held). r112's brief blamed a "WITH matched" search CTE; that CTE is
-- mail_thread_states' base, needed with or without a query, and is left as it is.
--
-- Two changes, everything else 20290406105700's body byte for byte:
--   1. The hit line is a scalar subquery under CASE WHEN q.pat IS NULL (a CASE never evaluates its
--      ELSE), not a lateral join: estimated cost 62,375, under jit_above_cost, so no JIT at all.
--   2. The function switches JIT off for itself: a page of 50 rows gains nothing from compiling 108
--      functions, and the next body that adds a join must not fall off the same cliff silently.
-- Output: md5 of row_to_json identical for 128 combinations of p_kind x waiting x awaiting x withhold
-- x query (PR body). Same signature, columns and grants.
-- ACCESS: service_role only; scripts/check_mail_function_grants.py reads it.

CREATE OR REPLACE FUNCTION public.list_mail_people(
  p_restaurant_id uuid,
  p_withhold_house_letters boolean DEFAULT true,
  p_waiting_only boolean DEFAULT false,
  p_after_at timestamp with time zone DEFAULT NULL::timestamp with time zone,
  p_after_key text DEFAULT NULL::text,
  p_limit integer DEFAULT 50,
  p_query text DEFAULT NULL::text,
  p_kind text DEFAULT NULL::text,
  p_awaiting boolean DEFAULT false,
  p_held_by uuid DEFAULT NULL::uuid
) RETURNS TABLE(
  key text,
  kind text,
  provider_id uuid,
  name text,
  last_at timestamp with time zone,
  last_line text,
  last_direction text,
  waiting boolean,
  waiting_since timestamp with time zone,
  open_threads integer,
  channels text[],
  newest_open_order_id uuid,
  newest_open_order_number text,
  unsent_status text,
  awaiting_since timestamp with time zone,
  hit_line text
)
    LANGUAGE sql STABLE SECURITY INVOKER
    SET search_path = ''
    SET jit = off
    AS $$
WITH q AS (
    SELECT public.mail_search_pattern(p_query) AS pat
),
-- No one of these is ever waiting, so "waiting only" lists none of them. Machines are not people.
ranked AS (
    -- Straight off the book (no copy rule, so no window over the whole house): a copy of a
    -- letter lands in the same minute as the original, so it moves no one's place.
    SELECT c.kind, c.from_address AS address,
           (c.kind || ':' || c.from_address) COLLATE "C" AS key,
           max(at_of.at) AS last_at,
           -- A guest's name is the newest From display name they wrote with (what the list shows); the
           -- search matches it as well as the address and the words.
           (array_agg(c.email_headers->>'from' ORDER BY c.created_at DESC)
              FILTER (WHERE c.kind = 'guest' AND lower(c.direction::text) = 'inbound'
                        AND NULLIF(c.email_headers->>'from', '') IS NOT NULL))[1] AS from_header,
           -- No answer yet: the newest letter that came in or left is the house's, it left,
           -- and it is 72 h old. A letter not yet sent is not one; an auto-reply is not one.
           CASE WHEN (array_agg(lower(c.direction::text) ORDER BY at_of.at DESC, c.id DESC)
                        FILTER (WHERE at_of.letter))[1] = 'outbound'
                 AND (array_agg(at_of.left_ok ORDER BY at_of.at DESC, c.id DESC)
                        FILTER (WHERE at_of.letter))[1]
                 AND max(at_of.at) FILTER (WHERE at_of.letter) < now() - interval '72 hours'
                THEN max(at_of.at) FILTER (WHERE at_of.letter) END AS awaiting_since,
           -- the words are read only when a search asks for them
           COALESCE(bool_or(CASE WHEN q.pat IS NULL THEN false ELSE c.message_text ~* q.pat END), false) AS text_hit
    FROM public.procurement_conversations c
    CROSS JOIN q
    CROSS JOIN LATERAL (SELECT
        COALESCE(CASE WHEN lower(c.direction::text) = 'inbound'
                      THEN c.received_at ELSE c.sent_at END, c.created_at) AS at,
        COALESCE(lower(c.direction::text) = 'inbound'
          OR c.status::text IN ('SENT', 'AUTO_SENT', 'SEND_UNCONFIRMED')
          OR (c.status IS NULL AND c.sent_at IS NOT NULL), false) AS letter,
        -- A letter that did not arrive did not leave: its thread says "Did not reach", so the
        -- row must not also say "No answer yet" (#2457, 20290406104100; kept so this body does not undo it).
        COALESCE((c.status::text IN ('SENT', 'AUTO_SENT')
          OR (c.status IS NULL AND c.sent_at IS NOT NULL))
          AND (c.email_headers->'delivery'->>'state') IS DISTINCT FROM 'did_not_arrive', false) AS left_ok) at_of
    WHERE c.restaurant_id = p_restaurant_id
      AND p_withhold_house_letters IS NOT TRUE
      AND p_waiting_only IS NOT TRUE
      AND c.kind <> 'vendor'
      AND (p_kind IS NULL OR c.kind = p_kind)
      AND c.from_address IS NOT NULL
      -- Sent or received only: an unsent reply is not the person's last word (#2494, 20290406103900;
      -- kept so this body does not undo it).
      AND (lower(c.direction::text) = 'inbound'
           OR (lower(c.direction::text) = 'outbound'
               AND (c.status::text IN ('SENT', 'AUTO_SENT', 'SEND_UNCONFIRMED')
                    OR (c.status IS NULL AND c.sent_at IS NOT NULL))))
      AND NOT COALESCE(lower(c.direction::text) = 'inbound'
            AND ((c.email_headers->'transport'->>'autoSubmitted') = 'true'
                 OR (c.email_headers->>'from') ~* '(^|[<\s"''])(mailer-daemon|postmaster)@'), false)
    GROUP BY c.kind, c.from_address
),
page AS (
    SELECT r.kind, r.address, r.key, r.last_at, r.awaiting_since
    FROM ranked r
    CROSS JOIN q
    WHERE (q.pat IS NULL OR r.address ~* q.pat OR r.text_hit OR r.from_header ~* q.pat
           -- a team member is named from the house's roster (the gateway's rule): the legacy
           -- roster (users.restaurant_id) and the people this house's access rows name
           OR (r.kind = 'team' AND EXISTS (
                 SELECT 1 FROM public.users u
                 WHERE lower(u.email) = r.address AND u.name ~* q.pat
                   AND (u.restaurant_id = p_restaurant_id
                        OR EXISTS (SELECT 1 FROM public.user_restaurant_access a
                                   WHERE a.user_id = u.user_id AND a.restaurant_id = p_restaurant_id
                                     AND a.is_active)))))
      AND (p_awaiting IS NOT TRUE OR r.awaiting_since IS NOT NULL)
      -- "Mine" (r112): as list_mail_vendors, inside the page before LIMIT.
      AND (p_held_by IS NULL OR EXISTS (
            SELECT 1 FROM public.mail_thread_holders h
            WHERE h.restaurant_id = p_restaurant_id
              AND h.person_key = r.key
              AND h.held_by = p_held_by))
      AND (p_after_at IS NULL
           OR r.last_at < p_after_at
           OR (r.last_at = p_after_at AND r.key > (p_after_key COLLATE "C")))
    ORDER BY r.last_at DESC, r.key COLLATE "C" ASC
    LIMIT greatest(1, least(COALESCE(p_limit, 50), 500))
),
others AS (
    -- The page's people only, read through mail_other_rows (one narrow call per person, off the index): a
    -- letter held in two mailboxes counts once, on the one thread it is kept on (20290406103200), automatic
    -- mail is no one's thread or last line, and an unsent reply is not the last word (20290406103900).
    SELECT pg.kind, pg.address, pg.key, pg.last_at, pg.awaiting_since,
           (array_agg(o.id ORDER BY o.at DESC, o.id DESC))[1] AS last_id,
           (array_agg(o.dir ORDER BY o.at DESC, o.id DESC))[1] AS last_direction,
           count(DISTINCT o.thread_key)::integer AS threads,
           array_agg(DISTINCT lower(o.channel)) AS channels
    FROM page pg
    CROSS JOIN LATERAL public.mail_other_rows(p_restaurant_id, p_withhold_house_letters, pg.kind, pg.address) o
    WHERE o.visible AND NOT o.automatic
    GROUP BY pg.kind, pg.address, pg.key, pg.last_at, pg.awaiting_since
),
merged AS (
    SELECT v.key, v.kind, v.provider_id, v.name, v.last_at, v.last_line,
           v.last_direction, v.waiting, v.waiting_since, v.open_threads,
           v.channels, v.newest_open_order_id, v.newest_open_order_number,
           v.unsent_status, v.awaiting_since
    FROM public.list_mail_vendors(p_restaurant_id, p_withhold_house_letters,
           p_waiting_only, p_after_at, p_after_key, p_limit, p_query, p_awaiting, p_held_by) v
    WHERE p_kind IS NULL OR p_kind = 'vendor'
    UNION ALL
    SELECT p.key::text, p.kind, NULL::uuid, p.address, p.last_at,
           public.mail_preview(lc.message_text), p.last_direction, false,
           NULL::timestamptz, p.threads, p.channels, NULL::uuid, NULL::text,
           NULL::text, p.awaiting_since
    FROM others p
    LEFT JOIN public.procurement_conversations lc
      ON lc.id = p.last_id AND lc.restaurant_id = p_restaurant_id
)
SELECT m.key, m.kind, m.provider_id, m.name, m.last_at, m.last_line,
       m.last_direction, m.waiting, m.waiting_since, m.open_threads,
       m.channels, m.newest_open_order_id, m.newest_open_order_number,
       m.unsent_status, m.awaiting_since,
       -- Asked only when a search names words (r113 mail-r113-4): a CASE never evaluates its ELSE,
       -- and as a scalar subquery the per-row read no longer inflates the plan's cost into JIT.
       CASE WHEN q.pat IS NULL THEN NULL::text ELSE (
         SELECT h.hit_line FROM (
        SELECT public.mail_hit_line(x.message_text, q.pat) AS hit_line
        FROM (
            SELECT l.message_text
            FROM public.mail_letter_rows(p_restaurant_id, p_withhold_house_letters, m.provider_id) l
            WHERE m.provider_id IS NOT NULL
              AND q.pat IS NOT NULL
              AND l.visible
              -- a caller whose house letters are withheld is quoted only what came in
              AND (p_withhold_house_letters IS NOT TRUE OR l.dir = 'inbound')
              AND l.message_text ~* q.pat
            ORDER BY l.at DESC, l.id DESC
            LIMIT 1
        ) x
        UNION ALL
        SELECT public.mail_hit_line(y.message_text, q.pat)
        FROM (
            SELECT c.message_text
            FROM public.procurement_conversations c
            WHERE m.provider_id IS NULL
              AND q.pat IS NOT NULL
              AND p_withhold_house_letters IS NOT TRUE
              AND c.restaurant_id = p_restaurant_id
              AND c.kind = m.kind
              AND c.from_address = m.name
              AND c.message_text ~* q.pat
              -- a letter that passed between them: it came in, or it left; never a draft or a machine's reply
              AND COALESCE(lower(c.direction::text) = 'inbound'
                           OR c.status::text IN ('SENT', 'AUTO_SENT', 'SEND_UNCONFIRMED')
                           OR (c.status IS NULL AND c.sent_at IS NOT NULL), false)
              AND NOT COALESCE(lower(c.direction::text) = 'inbound'
                    AND ((c.email_headers->'transport'->>'autoSubmitted') = 'true'
                         OR (c.email_headers->>'from') ~* '(^|[<\s"''])(mailer-daemon|postmaster)@'), false)
            ORDER BY COALESCE(CASE WHEN lower(c.direction::text) = 'inbound'
                                   THEN c.received_at ELSE c.sent_at END, c.created_at) DESC, c.id DESC
            LIMIT 1
        ) y
        LIMIT 1
         ) h
       ) END AS hit_line
FROM merged m
CROSS JOIN q
-- The words that matched (r109 mail-gap g5): the newest letter of this person
-- that holds the search, read through the same door as the list. A vendor's
-- letters come through mail_letter_rows, so a withheld letter (staff never
-- read the house's own) is never quoted and a copy is not a second letter. The
-- other kinds exist only for a caller who may read house letters at all.
ORDER BY m.last_at DESC, m.key COLLATE "C" ASC
LIMIT greatest(1, least(COALESCE(p_limit, 50), 500));
$$;

COMMENT ON FUNCTION public.list_mail_people(uuid, boolean, boolean, timestamp with time zone, text, integer, text, text, boolean, uuid) IS
  'One page of a house''s Mail people of every kind, newest first; p_held_by keeps the people one of '
  'whose threads that person has in this house. (the_mail_people_hit_line_is_read_only_when_searched)';

REVOKE ALL ON FUNCTION public.list_mail_people(uuid, boolean, boolean, timestamp with time zone, text, integer, text, text, boolean, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.list_mail_people(uuid, boolean, boolean, timestamp with time zone, text, integer, text, text, boolean, uuid)
  TO service_role;
