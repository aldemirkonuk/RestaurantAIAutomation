-- A guest who turns out to be a vendor is filed as one (r112 mail-gap g6).
--
-- WHY. The wide reading (`gmail_read_all`) files a letter from an address that
-- is not in the vendor book as a guest's. When the house learns the writer is
-- in fact a vendor ("They are a vendor..." on the guest's page), it adds the
-- address to a vendor's book and then calls this function: every letter of
-- that guest in THIS house, the ones they wrote and the house's own letters to
-- them, becomes that vendor's, and the notes the house kept under the guest
-- move to the vendor.
--
-- WHAT IT CHANGES, AND ONLY THAT:
--   procurement_conversations   kind 'guest' -> 'vendor', provider_id -> the
--                               vendor, for this house's rows whose
--                               from_address is the address.
--   mail_thread_notes           person_key 'guest:<address>' ->
--                               'vendor:<provider id>', this house only.
-- Nothing else on a row moves. `mirrored_by_grant_id`, `email_headers`,
-- `thread_key`, the read and the raw-deletion stamps stay as they were, so
-- revoking the grant that read a letter still finds it by provenance
-- (ADR 0118): with no vendor-only reading consented its raw mail is deleted
-- (a vendor row is tombstoned, not removed); with the vendor-only reading
-- consented it is kept and handed to that grant (decision 2026-11-19), the
-- same as every vendor letter the wide reading read, because the vendor-only
-- reader would now store it too.
--
-- `mail_thread_seen` and `mail_thread_snoozes` are not touched: on this schema
-- both key a vendor by provider_id NOT NULL, so a guest thread has no seen or
-- "Not now" row to move. When the person-key shape of those tables lands, this
-- function must move them too (follow-up recorded with ADR 0396's r112 note).
--
-- PAGES OF 1000, ONE TRANSACTION. The letters move 1000 at a time so no single
-- statement builds an unbounded id list, and nothing is returned per row, so
-- the PostgREST 1000-row response cap cannot cut a re-file short. All pages
-- commit together: a failure leaves the guest whole, never split across a
-- guest page and a vendor page. Rejected: paging from the gateway (one
-- transaction per page), which can stop half way.
--
-- REFUSED, BEFORE ANY ROW MOVES: a missing house, vendor or address; a vendor
-- that is not this house's or is deleted (P0002, the same as none). The
-- gateway checks the address is in that vendor's book before it calls; the
-- function does not read the book, which has two shapes (contact_email and
-- provider_contacts) the gateway already reads as one.
--
-- Service role only, SECURITY INVOKER (scripts/check_mail_function_grants.py).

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

  RETURN QUERY SELECT v_letters, v_notes;
END;
$$;

COMMENT ON FUNCTION public.mail_refile_guest_as_vendor(uuid, text, uuid) IS
  'r112 mail-gap g6: re-files one guest address''s letters in one house as a vendor''s (kind and provider_id only; grant stamps kept) and moves the house''s notes under that guest to the vendor. Pages of 1000 inside one transaction. Service role only.';

REVOKE ALL ON FUNCTION public.mail_refile_guest_as_vendor(uuid, text, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.mail_refile_guest_as_vendor(uuid, text, uuid) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mail_refile_guest_as_vendor(uuid, text, uuid) TO service_role;
