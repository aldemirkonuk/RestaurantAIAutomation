-- A Mail person page says who they are (r113 mail-gap g1).
--
-- mail_person_addresses answers, for one person of one house, the addresses
-- their letters came from and the house's own addresses those letters were
-- sent to, each with a letter count and the newest letter's time. It counts in
-- SQL, so a vendor with more than 1000 letters is counted whole: the gateway's
-- PostgREST reads stop at 1000 rows, an aggregate's answer is at most 21 rows.
--
-- What counts as a letter is what the thread page reads: the person's inbound
-- rows from mail_letter_rows (a vendor) or mail_other_rows (a team or guest
-- person), never a copy of the same Message-ID delivered twice and never
-- automatic mail (an out-of-office or a mailer-daemon bounce is not the person
-- writing). The rows are chosen by those functions and then joined back to
-- procurement_conversations by id AND restaurant_id for the two columns they do
-- not return (from_address, to_addresses).
--
-- side = 'from': the sender addresses, lower-cased, top 10 by letters then
--   newest. side = 'none': one row, the letters stored with no sender address
--   (written before from_address existed), so the page can say they exist
--   rather than under-count. side = 'to': the house's addresses among the
--   letters' To and Cc, top 10 - a house address is one of this house's
--   connected mailboxes (integration_oauth_connections.account_email) or its
--   own receiving address (restaurant_inbound_addresses, active or not: a
--   letter sent to an address the house retired was still sent to the house).
--   A Cc to someone outside the house is never listed.
--
-- p_withhold_house_letters (a caller who is not an owner or a manager): no
-- team or guest person at all (as mail_other_rows), and no 'to' rows - the
-- house's connected mailboxes are owners' and managers' own addresses, which
-- the thread page already withholds from staff (MailService.readMailboxes).
--
-- ACCESS: service_role only, as every Mail read (scripts/check_mail_function_grants.py).

CREATE FUNCTION public.mail_person_addresses(
  p_restaurant_id uuid,
  p_provider_id uuid DEFAULT NULL::uuid,
  p_kind text DEFAULT NULL::text,
  p_address text DEFAULT NULL::text,
  p_withhold_house_letters boolean DEFAULT true
) RETURNS TABLE(
  side text,
  address text,
  letters bigint,
  last_at timestamp with time zone
)
    LANGUAGE plpgsql STABLE SECURITY INVOKER
    SET search_path = ''
    AS $$
DECLARE
  v_ids uuid[];
BEGIN
  IF p_restaurant_id IS NULL THEN
    RETURN;
  END IF;
  -- One branch per kind of person, so the helper is only ever asked for one
  -- person: mail_letter_rows with no vendor named reads the whole house.
  IF p_provider_id IS NOT NULL THEN
    SELECT array_agg(l.id) INTO v_ids
    FROM public.mail_letter_rows(p_restaurant_id, true, p_provider_id) l
    WHERE l.dir = 'inbound' AND NOT l.duplicate AND NOT l.automatic;
  ELSIF p_kind IN ('team', 'guest') AND p_address IS NOT NULL
        AND p_withhold_house_letters IS NOT TRUE THEN
    SELECT array_agg(o.id) INTO v_ids
    FROM public.mail_other_rows(p_restaurant_id, false, p_kind, lower(p_address)) o
    WHERE o.dir = 'inbound' AND NOT o.automatic;
  ELSE
    RETURN;
  END IF;

  RETURN QUERY
  WITH ins AS (
      SELECT NULLIF(lower(btrim(c.from_address)), '') AS from_address,
             c.to_addresses,
             COALESCE(c.received_at, c.created_at) AS at
      FROM public.procurement_conversations c
      WHERE c.restaurant_id = p_restaurant_id
        AND c.id = ANY (COALESCE(v_ids, '{}'::uuid[]))
  ),
  house AS (
      SELECT lower(btrim(g.account_email)) AS a
      FROM public.integration_oauth_connections g
      WHERE g.restaurant_id = p_restaurant_id
        AND NULLIF(btrim(g.account_email), '') IS NOT NULL
      UNION
      SELECT lower(btrim(r.address))
      FROM public.restaurant_inbound_addresses r
      WHERE r.restaurant_id = p_restaurant_id
        AND NULLIF(btrim(r.address), '') IS NOT NULL
  ),
  from_rows AS (
      SELECT 'from'::text AS side, i.from_address AS address, count(*)::bigint AS letters, max(i.at) AS last_at
      FROM ins i
      WHERE i.from_address IS NOT NULL
      GROUP BY i.from_address
      ORDER BY 3 DESC, 4 DESC, 2
      LIMIT 10
  ),
  none_row AS (
      SELECT 'none'::text AS side, NULL::text AS address, count(*)::bigint AS letters, max(i.at) AS last_at
      FROM ins i
      WHERE i.from_address IS NULL
  ),
  to_rows AS (
      SELECT 'to'::text AS side, t.a AS address, count(*)::bigint AS letters, max(i.at) AS last_at
      FROM ins i
      CROSS JOIN LATERAL (
          SELECT DISTINCT lower(btrim(x)) AS a FROM unnest(i.to_addresses) x
      ) t
      WHERE p_withhold_house_letters IS NOT TRUE
        AND t.a IN (SELECT h.a FROM house h)
      GROUP BY t.a
      ORDER BY 3 DESC, 4 DESC, 2
      LIMIT 10
  )
  SELECT f.side, f.address, f.letters, f.last_at FROM from_rows f
  UNION ALL
  SELECT n.side, n.address, n.letters, n.last_at FROM none_row n WHERE n.letters > 0
  UNION ALL
  SELECT t.side, t.address, t.letters, t.last_at FROM to_rows t;
END;
$$;

COMMENT ON FUNCTION public.mail_person_addresses(uuid, uuid, text, text, boolean) IS
  'For one person of one house: the addresses their inbound letters came from (side from, top 10), '
  'the count with no sender address (side none), and the house''s own addresses they wrote to '
  '(side to, top 10; never for a withheld caller). Counted in SQL. (a_mail_person_page_says_who_they_are)';

REVOKE ALL ON FUNCTION public.mail_person_addresses(uuid, uuid, text, text, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mail_person_addresses(uuid, uuid, text, text, boolean) TO service_role;
