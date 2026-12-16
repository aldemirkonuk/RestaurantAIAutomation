-- The Mail list can show the people who wrote to one of the house's addresses (r115 mail-gap g6).
--
-- The filter is on the ROAD a letter arrived by, not on its To line: through an alias, a Bcc or a list
-- a letter's To names an address the house never connected.
--
--   a connected mailbox   the letter's mirrored_by_grant_id is a grant of THIS house whose
--                         account_email is the address (one mailbox connected by two people is two
--                         grants, and both are that address);
--   the Mudavym address   an inbound email with no grant whose to_addresses holds it, or one the
--                         webhook took in: that door stores no To and an empty Gmail thread id, and
--                         finds the house only by its active address. (A shared-mailbox letter has a
--                         Gmail thread id and no To: it is under no address.)
--
-- One letter delivered to two addresses is stored twice and shown once; it did come by both, so the
-- person is under both. Automatic mail puts no one under an address, as it puts no one on the list.
-- Staff (p_withhold_house_letters) have no such filter: which mailbox a letter came to is withheld from
-- them (MailService.readMailboxes), so SQL ignores the address.
--
-- Deploy order: p_house_address has a default and the gateway calls by name, so the running gateway
-- keeps working. The old signatures are dropped, or PostgREST would find two functions for one call.
-- ACCESS: service_role only; scripts/check_mail_function_grants.py reads it.

CREATE FUNCTION public.mail_people_by_house_address(
  p_restaurant_id uuid,
  p_house_address text DEFAULT NULL::text
) RETURNS TABLE(
  person_key text,
  house_address text,
  last_at timestamp with time zone
)
    LANGUAGE sql STABLE SECURITY INVOKER
    SET search_path = ''
    SET jit = off
    AS $$
WITH letters AS (
    -- A vendor's letters, through the list's own door.
    SELECT 'vendor:' || l.provider_id::text AS person_key, l.mirrored_by_grant_id, c.to_addresses,
           l.email_headers->>'gmail_thread_id' AS gmail_thread, lower(l.channel) AS channel, l.at
    FROM public.mail_letter_rows(p_restaurant_id, false, NULL) l
    JOIN public.procurement_conversations c ON c.id = l.id AND c.restaurant_id = p_restaurant_id
    WHERE l.dir = 'inbound' AND NOT l.automatic
    UNION ALL
    -- Team and guest letters: list_mail_people's own rule for who is on the list. Not mail_other_rows,
    -- which drops the second copy and with it the second address.
    SELECT c.kind || ':' || c.from_address, c.mirrored_by_grant_id, c.to_addresses,
           c.email_headers->>'gmail_thread_id', lower(c.channel::text), COALESCE(c.received_at, c.created_at)
    FROM public.procurement_conversations c
    WHERE c.restaurant_id = p_restaurant_id
      AND c.kind <> 'vendor'
      AND c.from_address IS NOT NULL
      AND lower(c.direction::text) = 'inbound'
      AND NOT COALESCE((c.email_headers->'transport'->>'autoSubmitted') = 'true'
                       OR (c.email_headers->>'from') ~* '(^|[<\s"''])(mailer-daemon|postmaster)@', false)
),
came AS (
    SELECT l.person_key, lower(btrim(g.account_email)) AS house_address, l.at
    FROM letters l
    JOIN public.integration_oauth_connections g
      ON g.id = l.mirrored_by_grant_id AND g.restaurant_id = p_restaurant_id
    UNION ALL
    SELECT l.person_key, lower(btrim(a.address)), l.at
    FROM letters l
    JOIN public.restaurant_inbound_addresses a
      ON a.restaurant_id = p_restaurant_id
     AND (lower(btrim(a.address)) = ANY (l.to_addresses)
          OR (a.is_active AND cardinality(l.to_addresses) = 0 AND l.gmail_thread = ''))
    WHERE l.mirrored_by_grant_id IS NULL AND l.channel = 'email'
)
SELECT w.person_key, w.house_address, max(w.at)
FROM came w
WHERE w.house_address <> ''
  AND (p_house_address IS NULL OR w.house_address = lower(btrim(p_house_address)))
GROUP BY w.person_key, w.house_address;
$$;
COMMENT ON FUNCTION public.mail_people_by_house_address(uuid, text) IS
  'Who wrote to which address of this house, by the road each letter arrived. (a_mail_vendor_list_can_show_one_house_address)';
REVOKE ALL ON FUNCTION public.mail_people_by_house_address(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mail_people_by_house_address(uuid, text) TO service_role;

-- The addresses of this house that have received a letter, newest letter first.
CREATE FUNCTION public.mail_house_addresses(
  p_restaurant_id uuid
) RETURNS TABLE(
  address text,
  last_at timestamp with time zone
)
    LANGUAGE sql STABLE SECURITY INVOKER
    SET search_path = ''
    AS $$
SELECT w.house_address, max(w.last_at)
FROM public.mail_people_by_house_address(p_restaurant_id) w
GROUP BY w.house_address
ORDER BY 2 DESC, 1;
$$;
COMMENT ON FUNCTION public.mail_house_addresses(uuid) IS
  'The addresses of this house that a letter has come to. (a_mail_vendor_list_can_show_one_house_address)';
REVOKE ALL ON FUNCTION public.mail_house_addresses(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mail_house_addresses(uuid) TO service_role;

-- 20290406105000's body byte for byte, plus p_house_address and its one condition in the page.
DROP FUNCTION public.list_mail_vendors(uuid, boolean, boolean, timestamp with time zone, text, integer, text, boolean, uuid);
CREATE FUNCTION public.list_mail_vendors(
  p_restaurant_id uuid,
  p_withhold_house_letters boolean DEFAULT true,
  p_waiting_only boolean DEFAULT false,
  p_after_at timestamp with time zone DEFAULT NULL::timestamp with time zone,
  p_after_key text DEFAULT NULL::text,
  p_limit integer DEFAULT 50,
  p_query text DEFAULT NULL::text,
  p_awaiting boolean DEFAULT false,
  p_held_by uuid DEFAULT NULL::uuid,
  p_house_address text DEFAULT NULL::text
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
  awaiting_since timestamp with time zone
)
    LANGUAGE sql STABLE SECURITY INVOKER
    SET search_path = ''
    AS $$
WITH t AS (
    SELECT *
    FROM public.mail_thread_states(p_restaurant_id, p_withhold_house_letters, NULL)
    -- A person is on the list once a letter has passed between them and the
    -- house. A draft-only thread is reachable under the person, never a row.
    WHERE last_visible_at IS NOT NULL
),
-- The house's newest letter to each vendor that has NOT left: queued in its
-- undo window, being sent, scheduled, failed, refused, or pulled back. A
-- vendor whose only letter is one of these stays on the list (QA round 16,
-- HARM 1: a first letter still queued made its vendor vanish, and with it the
-- only way to pull the letter back). Drafts are not here: they are not sent
-- and were never meant to be.
unsent AS (
    SELECT DISTINCT ON (l.provider_id)
           l.provider_id, l.id, l.at, l.status, l.channel
    FROM public.mail_letter_rows(p_restaurant_id, p_withhold_house_letters, NULL) l
    WHERE l.dir = 'outbound'
      AND l.status IN ('HOUSE_QUEUED', 'SENDING', 'AUTO_SENDING', 'SCHEDULED',
                       'AUTO_SEND_SCHEDULED', 'HOUSE_FAILED', 'SEND_REFUSED',
                       'RELAY_REFUSED', 'HOUSE_CANCELLED', 'CANCELLED')
    ORDER BY l.provider_id, l.at DESC, l.id DESC
),
-- The house's newest letter that left and came back: a delivery notice the
-- house reader kept wrote email_headers.delivery.state = 'did_not_arrive' on
-- it (r109 mail-gap g1). A delay ('delayed') is not here: Gmail is still trying.
bounced AS (
    SELECT DISTINCT ON (l.provider_id)
           l.provider_id, l.id, l.at, 'did_not_arrive'::text AS status
    FROM public.mail_letter_rows(p_restaurant_id, p_withhold_house_letters, NULL) l
    WHERE l.dir = 'outbound'
      -- A letter that left (SENT, AUTO_SENT, SEND_UNCONFIRMED, or an older row
      -- with a sent_at), and not a second copy: a notice proves it left.
      AND l.visible
      AND (l.email_headers->'delivery'->>'state') = 'did_not_arrive'
    ORDER BY l.provider_id, l.at DESC, l.id DESC
),
-- The search (r28 mail gap 16), NULL for none: see mail_search_pattern.
q AS (
    SELECT public.mail_search_pattern(p_query) AS pat
),
-- The people a search finds by a thread's subject or order number, or by the
-- words of a letter this caller may read (a withheld letter is not read:
-- mail_letter_rows removed it first; a second copy is not a letter). Worked
-- out once per call, and only when there is a search: with none, nothing
-- below asks for it.
hits AS (
    SELECT t.provider_id
    FROM t, q
    WHERE t.subject ~* q.pat
       OR t.order_number ~* q.pat
    UNION
    SELECT l.provider_id
    FROM public.mail_letter_rows(p_restaurant_id, p_withhold_house_letters, NULL) l, q
    WHERE NOT l.duplicate
      AND l.message_text ~* q.pat
),
newest AS (
    SELECT DISTINCT ON (t.provider_id)
           t.provider_id, t.last_visible_at, t.last_id, t.last_direction
    FROM t
    ORDER BY t.provider_id, t.last_visible_at DESC, t.thread_key DESC
),
person AS (
    SELECT t.provider_id,
           bool_or(t.waiting) AS waiting,
           min(t.waiting_since) FILTER (WHERE t.waiting) AS waiting_since,
           (count(*) FILTER (WHERE t.waiting OR t.order_open))::integer AS open_threads,
           ARRAY(SELECT DISTINCT ch
                 FROM t t2, unnest(t2.channels) ch
                 WHERE t2.provider_id = t.provider_id
                 ORDER BY ch) AS channels,
           -- F2: the order chip comes from the newest waiting thread first,
           -- then the newest open order.
           (array_agg(t.order_id ORDER BY t.waiting DESC, t.order_created_at DESC NULLS LAST,
                                         t.last_visible_at DESC)
              FILTER (WHERE t.order_open))[1] AS newest_open_order_id,
           (array_agg(t.order_number ORDER BY t.waiting DESC, t.order_created_at DESC NULLS LAST,
                                             t.last_visible_at DESC)
              FILTER (WHERE t.order_open))[1] AS newest_open_order_number
    FROM t
    GROUP BY t.provider_id
),
keyed AS (
    -- People with letters: placed by their newest letter. An unsent letter
    -- newer than that is named, but never moves them up the list.
    SELECT ('vendor:' || p.provider_id::text) COLLATE "C" AS key,
           p.provider_id,
           n.last_visible_at AS last_at,
           n.last_id,
           n.last_direction,
           p.waiting,
           p.waiting_since,
           p.open_threads,
           p.channels,
           p.newest_open_order_id,
           p.newest_open_order_number,
           -- A letter not yet left is named when it is newer than the newest
           -- letter; one that did not arrive when it IS the newest letter (it
           -- left, so it is the newest letter itself). An answer after it, or a
           -- later letter that left, ends the chip.
           COALESCE(CASE WHEN u.at > n.last_visible_at THEN u.status END,
                    CASE WHEN b.id = n.last_id THEN b.status END) AS unsent_status,
           -- No answer yet: the newest letter is the house's, it left, and it is 72 h old.
           CASE WHEN p_withhold_house_letters IS NOT TRUE
                 AND NOT p.waiting
                 AND n.last_direction = 'outbound'
                 AND n.last_visible_at < now() - interval '72 hours'
                 AND EXISTS (SELECT 1 FROM public.procurement_conversations hl
                             WHERE hl.id = n.last_id AND hl.restaurant_id = p_restaurant_id
                               AND (hl.status::text IN ('SENT', 'AUTO_SENT')
                                    OR (hl.status IS NULL AND hl.sent_at IS NOT NULL))
                               -- A letter that did not arrive awaits no answer.
                               AND (hl.email_headers->'delivery'->>'state') IS DISTINCT FROM 'did_not_arrive')
                THEN n.last_visible_at END AS awaiting_since
    FROM person p
    JOIN newest n ON n.provider_id = p.provider_id
    LEFT JOIN unsent u ON u.provider_id = p.provider_id
    LEFT JOIN bounced b ON b.provider_id = p.provider_id
    UNION ALL
    -- People with only an unsent letter: placed by that letter, never waiting.
    SELECT ('vendor:' || u.provider_id::text) COLLATE "C",
           u.provider_id,
           u.at,
           u.id,
           'outbound',
           false,
           NULL::timestamptz,
           0,
           ARRAY[lower(u.channel)]::text[],
           NULL::uuid,
           NULL::text,
           u.status,
           NULL::timestamptz
    FROM unsent u
    WHERE NOT EXISTS (SELECT 1 FROM person p WHERE p.provider_id = u.provider_id)
),
page AS (
    SELECT k.*, pr.name::text AS name
    FROM keyed k
    LEFT JOIN public.providers pr ON pr.id = k.provider_id
    CROSS JOIN q
    WHERE (p_waiting_only IS NOT TRUE OR k.waiting)
      AND (p_awaiting IS NOT TRUE OR k.awaiting_since IS NOT NULL)
      -- A person matches by their name, or is one of the search's hits.
      AND (q.pat IS NULL
           OR pr.name::text ~* q.pat
           OR k.provider_id IN (SELECT h.provider_id FROM hits h))
      -- "Mine" (r112): only a person one of whose threads this caller has, in
      -- this house. Inside the page, before LIMIT, so a page is a full page of
      -- theirs and the next page is the next of theirs.
      AND (p_held_by IS NULL OR EXISTS (
            SELECT 1 FROM public.mail_thread_holders h
            WHERE h.restaurant_id = p_restaurant_id
              AND h.person_key = k.key
              AND h.held_by = p_held_by))
      -- One of the house's addresses (r115): only a person with a letter that came by it. Inside the
      -- page, before LIMIT, as "Mine". A caller whose house letters are withheld has no such filter.
      AND (p_house_address IS NULL OR p_withhold_house_letters IS TRUE OR k.key IN (
            SELECT w.person_key
            FROM public.mail_people_by_house_address(p_restaurant_id, p_house_address) w))
      AND (p_after_at IS NULL
           OR k.last_at < p_after_at
           OR (k.last_at = p_after_at AND k.key > (p_after_key COLLATE "C")))
    ORDER BY k.last_at DESC, k.key ASC
    LIMIT greatest(1, least(COALESCE(p_limit, 50), 500))
)
-- Each row's line is its newest letter's preview, worked out for this page
-- only (r35 mail, gap 12). The letter was read through mail_letter_rows
-- above, so a letter withheld from this caller is never the one named.
SELECT p.key::text,
       'vendor'::text AS kind,
       p.provider_id,
       p.name,
       p.last_at,
       public.mail_preview(lc.message_text) AS last_line,
       p.last_direction,
       p.waiting,
       p.waiting_since,
       p.open_threads,
       p.channels,
       p.newest_open_order_id,
       p.newest_open_order_number,
       p.unsent_status,
       p.awaiting_since
FROM page p
LEFT JOIN public.procurement_conversations lc
  ON lc.id = p.last_id AND lc.restaurant_id = p_restaurant_id
ORDER BY p.last_at DESC, p.key ASC;
$$;

COMMENT ON FUNCTION public.list_mail_vendors(uuid, boolean, boolean, timestamp with time zone, text, integer, text, boolean, uuid, text) IS
  'One page of a house''s vendor people, newest first; p_held_by keeps the people one of whose threads '
  'that person has, p_house_address the people with a letter that came to that address of the house. '
  '(a_mail_vendor_list_can_show_one_house_address)';
REVOKE ALL ON FUNCTION public.list_mail_vendors(uuid, boolean, boolean, timestamp with time zone, text, integer, text, boolean, uuid, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.list_mail_vendors(uuid, boolean, boolean, timestamp with time zone, text, integer, text, boolean, uuid, text)
  TO service_role;
