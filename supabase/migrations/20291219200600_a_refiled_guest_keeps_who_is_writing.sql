-- A re-filed guest keeps who is writing a reply on their threads (r114
-- mail-gap g3, merge train of December 2026).
--
-- WHY. 20291219200500 adds mail_thread_writers, keyed by person_key like
-- mail_thread_holders and mail_thread_seen. mail_refile_guest_as_vendor
-- (latest definition 20290406105300) moves those two but not the new table,
-- so a reply being written to a guest who is then re-filed as a vendor would
-- read as nobody's on the vendor's thread, and its guest-key row would be
-- left behind. scripts/check_refile_names_person_key_tables.py (claim
-- MAIL-REFILE-NAMES-EVERY-PERSON-KEY-TABLE) fails when a person-keyed table
-- is not named by the latest definition.
--
-- WHAT IT CHANGES. The same function, redefined, plus: mail_thread_writers
-- rows under 'guest:<address>' move to 'vendor:<provider id>' in this house.
-- Where the same writer already has a vendor row on the same thread, the
-- later beat stands. Named only if the table exists (to_regclass).
-- Everything else is as 20290406105300 left it.

CREATE OR REPLACE FUNCTION public.mail_refile_guest_as_vendor(
  p_restaurant_id uuid,
  p_address text,
  p_provider_id uuid
)
RETURNS TABLE (letters integer, notes integer)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_address text := lower(btrim(coalesce(p_address, '')));
  v_page integer;
  v_letters integer := 0;
  v_notes integer := 0;
BEGIN
  IF p_restaurant_id IS NULL OR p_provider_id IS NULL
     OR v_address !~ '^[^\s:@]+@[^\s:@]+$' THEN
    RAISE EXCEPTION 'mail_refile_guest_as_vendor: a house, a vendor and one address are needed'
      USING ERRCODE = '22023';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.providers p
     WHERE p.id = p_provider_id
       AND p.restaurant_id = p_restaurant_id
       AND p.deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION 'mail_refile_guest_as_vendor: no such vendor in this house'
      USING ERRCODE = 'P0002';
  END IF;

  LOOP
    UPDATE public.procurement_conversations c
       SET kind = 'vendor',
           provider_id = p_provider_id
     WHERE c.id IN (
       SELECT g.id
         FROM public.procurement_conversations g
        WHERE g.restaurant_id = p_restaurant_id
          AND g.kind = 'guest'
          AND lower(g.from_address) = v_address
        ORDER BY g.id
        LIMIT 1000
        FOR UPDATE
     );
    GET DIAGNOSTICS v_page = ROW_COUNT;
    v_letters := v_letters + v_page;
    EXIT WHEN v_page < 1000;
  END LOOP;

  UPDATE public.mail_thread_notes n
     SET person_key = 'vendor:' || p_provider_id::text
   WHERE n.restaurant_id = p_restaurant_id
     AND n.person_key = 'guest:' || v_address;
  GET DIAGNOSTICS v_notes = ROW_COUNT;

  -- Who has the thread (mail_thread_holders, r111 mail-gap g2) moves with it,
  -- or the vendor's thread shows nobody and offers "Take it" while the holder's
  -- Mine list loses it. Where a vendor row for the same thread already stands,
  -- the newer hold of the two is kept (one holder per thread). The table is
  -- named only when it exists, so this runs in either order with its PR.
  IF to_regclass('public.mail_thread_holders') IS NOT NULL THEN
    DELETE FROM public.mail_thread_holders v
     USING public.mail_thread_holders g
     WHERE v.restaurant_id = p_restaurant_id AND g.restaurant_id = p_restaurant_id
       AND v.person_key = 'vendor:' || p_provider_id::text
       AND g.person_key = 'guest:' || v_address
       AND v.thread_key = g.thread_key
       AND g.held_at > v.held_at;
    DELETE FROM public.mail_thread_holders g
     WHERE g.restaurant_id = p_restaurant_id
       AND g.person_key = 'guest:' || v_address
       AND EXISTS (SELECT 1 FROM public.mail_thread_holders v
                    WHERE v.restaurant_id = p_restaurant_id
                      AND v.person_key = 'vendor:' || p_provider_id::text
                      AND v.thread_key = g.thread_key);
    UPDATE public.mail_thread_holders h
       SET person_key = 'vendor:' || p_provider_id::text
     WHERE h.restaurant_id = p_restaurant_id
       AND h.person_key = 'guest:' || v_address;
  END IF;

  -- Who has read the thread (mail_thread_seen) once it is keyed by person
  -- (#2751): the later "seen through" of the two is kept, per reader.
  IF to_regclass('public.mail_thread_seen') IS NOT NULL
     AND EXISTS (SELECT 1 FROM information_schema.columns c
                  WHERE c.table_schema = 'public' AND c.table_name = 'mail_thread_seen'
                    AND c.column_name = 'person_key') THEN
    DELETE FROM public.mail_thread_seen v
     USING public.mail_thread_seen g
     WHERE v.restaurant_id = p_restaurant_id AND g.restaurant_id = p_restaurant_id
       AND v.user_id = g.user_id
       AND v.person_key = 'vendor:' || p_provider_id::text
       AND g.person_key = 'guest:' || v_address
       AND v.thread_key = g.thread_key
       AND g.seen_through > v.seen_through;
    DELETE FROM public.mail_thread_seen g
     WHERE g.restaurant_id = p_restaurant_id
       AND g.person_key = 'guest:' || v_address
       AND EXISTS (SELECT 1 FROM public.mail_thread_seen v
                    WHERE v.restaurant_id = p_restaurant_id AND v.user_id = g.user_id
                      AND v.person_key = 'vendor:' || p_provider_id::text
                      AND v.thread_key = g.thread_key);
    -- A vendor key carries its provider_id (mail_thread_seen_person_key_shape,
    -- 104600); a guest key carries none. Both move together, or the CHECK
    -- refuses the whole refile.
    UPDATE public.mail_thread_seen s
       SET person_key = 'vendor:' || p_provider_id::text,
           provider_id = p_provider_id
     WHERE s.restaurant_id = p_restaurant_id
       AND s.person_key = 'guest:' || v_address;
  END IF;

  -- Who is writing a reply (mail_thread_writers, r114 mail-gap g3) moves with
  -- the thread too, or a reply being written to the guest reads as nobody's
  -- once the thread is the vendor's. Per writer and thread, the later beat of
  -- the two stands (one row: the primary key is house, thread, person, user).
  IF to_regclass('public.mail_thread_writers') IS NOT NULL THEN
    DELETE FROM public.mail_thread_writers v
     USING public.mail_thread_writers g
     WHERE v.restaurant_id = p_restaurant_id AND g.restaurant_id = p_restaurant_id
       AND v.user_id = g.user_id
       AND v.person_key = 'vendor:' || p_provider_id::text
       AND g.person_key = 'guest:' || v_address
       AND v.thread_key = g.thread_key
       AND g.at > v.at;
    DELETE FROM public.mail_thread_writers g
     WHERE g.restaurant_id = p_restaurant_id
       AND g.person_key = 'guest:' || v_address
       AND EXISTS (SELECT 1 FROM public.mail_thread_writers v
                    WHERE v.restaurant_id = p_restaurant_id AND v.user_id = g.user_id
                      AND v.person_key = 'vendor:' || p_provider_id::text
                      AND v.thread_key = g.thread_key);
    UPDATE public.mail_thread_writers w
       SET person_key = 'vendor:' || p_provider_id::text
     WHERE w.restaurant_id = p_restaurant_id
       AND w.person_key = 'guest:' || v_address;
  END IF;

  RETURN QUERY SELECT v_letters, v_notes;
END;
$$;

COMMENT ON FUNCTION public.mail_refile_guest_as_vendor(uuid, text, uuid) IS
  'r112 mail-gap g6: re-files one guest address''s letters in one house as a vendor''s (kind and provider_id only; grant stamps kept) and moves the house''s notes, holders, seen marks and who-is-writing rows under that guest to the vendor. Pages of 1000 inside one transaction. Service role only.';

REVOKE ALL ON FUNCTION public.mail_refile_guest_as_vendor(uuid, text, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.mail_refile_guest_as_vendor(uuid, text, uuid) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mail_refile_guest_as_vendor(uuid, text, uuid) TO service_role;
