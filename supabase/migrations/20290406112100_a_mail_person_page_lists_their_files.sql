-- A Mail person page lists every file their letters carried (r113 mail-gap g2).
--
-- mail_person_files answers one page of the files stored with one person's
-- letters in one house, newest first, keyset-paged on (at desc, id desc): `at`
-- is the file's stored time, else its letter's (created_at is nullable on old
-- rows). Keyset, not offset, so a file arriving between two pages neither
-- repeats nor hides a row, and a page is at most 101 rows: the gateway's
-- PostgREST 1000-row cap is never reached however many files there are.
--
-- Which letters: exactly the ones the thread page reads, chosen by the same
-- helpers mail_thread_letters / mail_thread_letters_other use, with the same
-- withholding: mail_letter_rows(house, p_withhold_house_letters, vendor)
-- hides the house's unsent drafts and cancelled letters from a withheld caller,
-- and a second copy of one Message-ID is not a letter (its file is the copy's
-- file, so it is not listed twice). A team or guest person is read only when
-- the caller is not withheld (mail_other_rows reads nothing otherwise).
--
-- Which files: conversation_attachments joined on the letter's id AND on
-- restaurant_id: a file row naming this house, or naming none (rows written
-- before restaurant_id was set; the letter already proves the house). A file
-- row that names ANOTHER house is never listed, even under this house's letter.
--
-- p_person_key: 'vendor:<uuid>', 'team:<address>' or 'guest:<address>' (the
-- Mail person key). Anything else reads nothing.
--
-- ACCESS: service_role only, as every Mail read (scripts/check_mail_function_grants.py).

CREATE FUNCTION public.mail_person_files(
  p_restaurant_id uuid,
  p_person_key text,
  p_withhold_house_letters boolean DEFAULT true,
  p_before timestamp with time zone DEFAULT NULL::timestamp with time zone,
  p_before_id uuid DEFAULT NULL::uuid,
  p_limit integer DEFAULT 51
) RETURNS TABLE(
  id uuid,
  filename text,
  mime_type text,
  size_bytes bigint,
  bytes_deleted_at timestamp with time zone,
  at timestamp with time zone,
  letter_id uuid,
  letter_at timestamp with time zone,
  letter_direction text,
  thread_key text
)
    LANGUAGE plpgsql STABLE SECURITY INVOKER
    SET search_path = ''
    AS $$
DECLARE
  v_key text := btrim(COALESCE(p_person_key, ''));
  v_limit integer := greatest(1, least(COALESCE(p_limit, 51), 101));
  v_provider uuid;
  v_kind text;
  v_address text;
BEGIN
  IF p_restaurant_id IS NULL THEN
    RETURN;
  END IF;
  IF v_key ~* '^vendor:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    v_provider := substring(v_key FROM 8)::uuid;
  ELSIF v_key ~* '^(team|guest):[^\s:@]+@[^\s:@]+$' AND p_withhold_house_letters IS NOT TRUE THEN
    v_kind := lower(split_part(v_key, ':', 1));
    v_address := lower(substring(v_key FROM position(':' IN v_key) + 1));
  ELSE
    RETURN;
  END IF;

  RETURN QUERY
  WITH letters AS (
      SELECT l.id, l.at, l.dir, l.thread_key
      FROM public.mail_letter_rows(p_restaurant_id, p_withhold_house_letters, v_provider) l
      WHERE v_provider IS NOT NULL AND NOT l.duplicate
      UNION ALL
      SELECT o.id, o.at, o.dir, o.thread_key
      FROM public.mail_other_rows(p_restaurant_id, false, v_kind, v_address) o
      WHERE v_kind IS NOT NULL
  ),
  files AS (
      SELECT a.id, a.filename, a.mime_type, a.size_bytes, a.bytes_deleted_at,
             COALESCE(a.created_at, l.at) AS f_at,
             l.id AS l_id, l.at AS l_at, l.dir AS l_dir, l.thread_key AS l_key
      FROM letters l
      JOIN public.conversation_attachments a
        ON a.conversation_id = l.id
       AND (a.restaurant_id = p_restaurant_id OR a.restaurant_id IS NULL)
  )
  SELECT f.id, f.filename, f.mime_type, f.size_bytes, f.bytes_deleted_at, f.f_at,
         f.l_id, f.l_at, f.l_dir, f.l_key
  FROM files f
  WHERE p_before IS NULL
     OR f.f_at < p_before
     OR (f.f_at = p_before AND f.id < p_before_id)
  ORDER BY f.f_at DESC, f.id DESC
  LIMIT v_limit;
END;
$$;

COMMENT ON FUNCTION public.mail_person_files(uuid, text, boolean, timestamp with time zone, uuid, integer) IS
  'One page of the files one person''s letters carried in one house, newest first, keyset (at desc, id desc), '
  'at most 101 rows. The thread page''s letters and withholding; a file row naming another house never. '
  '(a_mail_person_page_lists_their_files)';

REVOKE ALL ON FUNCTION public.mail_person_files(uuid, text, boolean, timestamp with time zone, uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mail_person_files(uuid, text, boolean, timestamp with time zone, uuid, integer) TO service_role;
