-- Clear many waiting people at once (r114 mail-gap g4).
--
-- WHY
-- ---
-- Waiting was cleared one letter (mail_letter_mark_no_reply) or one thread
-- ("Not now") at a time. After a weekend of vendor "Thanks!" letters an owner
-- opened twenty threads to say twenty times that nothing needs an answer.
-- These two functions let the Waiting view choose people and say it once, and
-- take it back once.
--
-- WHAT IS MARKED (the invariant)
-- ------------------------------
-- For each named vendor of THIS house, every thread the list itself calls
-- waiting (mail_thread_states.waiting: its newest visible letter owes a reply
-- and it is not put off with Not now) gets one mark on that newest letter.
-- A mark settles its letter and every earlier letter of the thread
-- (mail_letter_rows), so one mark per waiting thread clears the person, and a
-- letter that arrives after the statement's snapshot still waits. A thread
-- that is not waiting (answered, put off, already marked) is not touched.
--
-- WHY THE IDS COME BACK AS ONE jsonb VALUE
-- ----------------------------------------
-- PostgREST caps a set-returning RPC at max_rows (1000). A vendor with more
-- waiting threads than that would get every thread marked and only 1000 ids
-- back, so Undo would leave the rest marked. One scalar jsonb is one row.
--
-- WHO
-- ---
-- The gateway decides who may (owner or manager, MailService); these decide
-- what may be marked: received letters of THIS house. SECURITY INVOKER,
-- EXECUTE for service_role only (check_mail_function_grants.py).

CREATE FUNCTION public.mail_people_mark_no_reply(
  p_restaurant_id uuid,
  p_provider_ids uuid[],
  p_marked_by uuid DEFAULT NULL::uuid
) RETURNS jsonb
    LANGUAGE plpgsql VOLATILE SECURITY INVOKER
    SET search_path = ''
    AS $$
DECLARE
  v_out jsonb;
BEGIN
  IF p_restaurant_id IS NULL OR p_provider_ids IS NULL OR cardinality(p_provider_ids) > 50 THEN
    RAISE EXCEPTION 'name between one and 50 vendors' USING ERRCODE = '22023';
  END IF;
  WITH targets AS (
    SELECT p.provider_id, st.last_id
    FROM (SELECT DISTINCT x AS provider_id FROM unnest(p_provider_ids) x WHERE x IS NOT NULL) p
    -- The list's own waiting rule, read as an owner reads it (no letter withheld).
    CROSS JOIN LATERAL public.mail_thread_states(p_restaurant_id, false, p.provider_id) st
    WHERE st.waiting
      AND st.last_id IS NOT NULL
  ),
  marked AS (
    INSERT INTO public.mail_letter_no_reply_marks (conversation_id, restaurant_id, marked_by)
    SELECT t.last_id, p_restaurant_id, p_marked_by
    FROM targets t
    JOIN public.procurement_conversations c
      ON c.id = t.last_id
     AND c.restaurant_id = p_restaurant_id
     AND lower(c.direction::text) = 'inbound'
    ON CONFLICT (conversation_id) DO NOTHING
    RETURNING conversation_id
  )
  SELECT COALESCE(jsonb_object_agg(g.provider_id::text, g.ids), '{}'::jsonb)
    INTO v_out
  FROM (
    SELECT t.provider_id, jsonb_agg(m.conversation_id ORDER BY m.conversation_id) AS ids
    FROM marked m
    JOIN targets t ON t.last_id = m.conversation_id
    GROUP BY t.provider_id
  ) g;
  RETURN v_out;
END
$$;

COMMENT ON FUNCTION public.mail_people_mark_no_reply(uuid, uuid[], uuid) IS
  'Marks the newest letter of every waiting thread of each named vendor of a house as needing no '
  'reply (the list''s own waiting rule, mail_thread_states). Returns {provider_id: [letter ids it '
  'marked]} as one value, so the 1000-row cap never cuts the list Undo needs. '
  '(many_waiting_people_need_no_reply_at_once, r114 mail-gap g4)';

-- Undo: takes back exactly the marks named, and only this house's.
CREATE FUNCTION public.mail_people_unmark_no_reply(
  p_restaurant_id uuid,
  p_conversation_ids uuid[]
) RETURNS jsonb
    LANGUAGE sql VOLATILE SECURITY INVOKER
    SET search_path = ''
    AS $$
WITH gone AS (
  DELETE FROM public.mail_letter_no_reply_marks k
  WHERE k.restaurant_id = p_restaurant_id
    AND k.conversation_id = ANY (COALESCE(p_conversation_ids, ARRAY[]::uuid[]))
  RETURNING k.conversation_id
)
SELECT COALESCE(jsonb_agg(g.conversation_id ORDER BY g.conversation_id), '[]'::jsonb) FROM gone g;
$$;

COMMENT ON FUNCTION public.mail_people_unmark_no_reply(uuid, uuid[]) IS
  'Takes back the named "needs no reply" marks of one house; returns the ids taken back as one '
  'value. (many_waiting_people_need_no_reply_at_once, r114 mail-gap g4)';

REVOKE ALL ON FUNCTION public.mail_people_mark_no_reply(uuid, uuid[], uuid),
  public.mail_people_unmark_no_reply(uuid, uuid[])
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mail_people_mark_no_reply(uuid, uuid[], uuid),
  public.mail_people_unmark_no_reply(uuid, uuid[])
  TO service_role;
