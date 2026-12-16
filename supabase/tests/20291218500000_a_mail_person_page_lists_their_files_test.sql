-- A Mail person page lists their files (migration a_mail_person_page_lists_their_files; r113 mail-gap g2).
-- Run: pgtest.sh lane <worktree> <label>. One transaction, rolled back; synthetic rows only.
begin;
ALTER TABLE public.procurement_conversations DROP CONSTRAINT IF EXISTS procurement_conversations_order_id_fkey,
  DROP CONSTRAINT IF EXISTS procurement_conversations_provider_id_fkey,
  DROP CONSTRAINT IF EXISTS procurement_conversations_restaurant_id_fkey,
  DROP CONSTRAINT IF EXISTS procurement_conversations_send_requested_by_fkey;
ALTER TABLE public.conversation_attachments DROP CONSTRAINT IF EXISTS conversation_attachments_restaurant_id_fkey,
  DROP CONSTRAINT IF EXISTS conversation_attachments_provider_id_fkey,
  DROP CONSTRAINT IF EXISTS conversation_attachments_order_id_fkey;
CREATE OR REPLACE FUNCTION pg_temp.ok(cond boolean, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF cond IS NOT TRUE THEN RAISE EXCEPTION 'FAIL %', label; END IF; RAISE NOTICE 'PASS %', label; END $$;

-- House H (1111), vendor V: a received letter (2 files), the house's sent reply (1 file), the house's unsent
-- draft (1 file), a second copy of the received letter (its own copy of a file), and one letter whose file row
-- names house H2. A guest G of H wrote once (1 file). House H2 has V too (1 file).
INSERT INTO public.procurement_conversations
  (id, restaurant_id, provider_id, kind, from_address, direction, channel, message_text, status, thread_key, received_at, sent_at, created_at, email_headers, message_id) VALUES
  ('a0000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'c0000000-0000-4000-8000-000000000001', 'vendor', 'sales@v.example', 'inbound', 'email', 'Prices', 'RECEIVED', 'gm:v1', '2027-02-01 09:00+00', NULL, '2027-02-01 09:00+00', '{}', '<m1@v>'),
  ('a0000000-0000-4000-8000-000000000002', '11111111-1111-4111-8111-111111111111', 'c0000000-0000-4000-8000-000000000001', 'vendor', NULL, 'outbound', 'email', 'Thanks', 'SENT', 'gm:v1', NULL, '2027-02-02 09:00+00', '2027-02-02 09:00+00', '{}', '<m2@h>'),
  ('a0000000-0000-4000-8000-000000000003', '11111111-1111-4111-8111-111111111111', 'c0000000-0000-4000-8000-000000000001', 'vendor', NULL, 'outbound', 'email', 'Draft', 'HOUSE_DRAFT', 'gm:v1', NULL, NULL, '2027-02-03 09:00+00', '{}', NULL),
  ('a0000000-0000-4000-8000-000000000004', '11111111-1111-4111-8111-111111111111', 'c0000000-0000-4000-8000-000000000001', 'vendor', 'sales@v.example', 'inbound', 'email', 'Prices', 'RECEIVED', 'gm:v1-copy', '2027-02-01 09:00+00', NULL, '2027-02-01 09:05+00', '{}', '<m1@v>'),
  ('a0000000-0000-4000-8000-000000000005', '11111111-1111-4111-8111-111111111111', 'c0000000-0000-4000-8000-000000000001', 'vendor', 'sales@v.example', 'inbound', 'email', 'Odd', 'RECEIVED', 'gm:v2', '2027-02-04 09:00+00', NULL, '2027-02-04 09:00+00', '{}', '<m5@v>'),
  ('e0000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', NULL, 'guest', 'jane@x.example', 'inbound', 'email', 'Menu?', 'DELIVERED', 'gm:g', '2027-01-05 10:00+00', NULL, '2027-01-05 10:00+00', '{}', NULL),
  ('d0000000-0000-4000-8000-000000000001', '22222222-2222-4222-8222-222222222222', 'c0000000-0000-4000-8000-000000000001', 'vendor', 'other@v.example', 'inbound', 'email', 'Other', 'RECEIVED', 'gm:x', '2027-03-01 09:00+00', NULL, '2027-03-01 09:00+00', '{}', NULL);

INSERT INTO public.conversation_attachments (id, conversation_id, restaurant_id, filename, mime_type, size_bytes, storage_path, created_at, bytes_deleted_at) VALUES
  ('f0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'prices.pdf', 'application/pdf', 1000, 'p/1', '2027-02-01 09:00+00', NULL),
  ('f0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000001', NULL, 'photo.jpg', 'image/jpeg', 2000, 'p/2', '2027-02-01 09:00+00', '2027-02-20 00:00+00'),
  ('f0000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000002', '11111111-1111-4111-8111-111111111111', 'order.pdf', 'application/pdf', 3000, 'p/3', '2027-02-02 09:00+00', NULL),
  ('f0000000-0000-4000-8000-000000000004', 'a0000000-0000-4000-8000-000000000003', '11111111-1111-4111-8111-111111111111', 'draft.pdf', 'application/pdf', 4000, 'p/4', '2027-02-03 09:00+00', NULL),
  ('f0000000-0000-4000-8000-000000000005', 'a0000000-0000-4000-8000-000000000004', '11111111-1111-4111-8111-111111111111', 'prices.pdf', 'application/pdf', 1000, 'p/5', '2027-02-01 09:05+00', NULL),
  ('f0000000-0000-4000-8000-000000000006', 'a0000000-0000-4000-8000-000000000005', '22222222-2222-4222-8222-222222222222', 'odd.pdf', 'application/pdf', 6000, 'p/6', '2027-02-04 09:00+00', NULL),
  ('f0000000-0000-4000-8000-000000000007', 'e0000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'menu.pdf', 'application/pdf', 7000, 'p/7', '2027-01-05 10:00+00', NULL),
  ('f0000000-0000-4000-8000-000000000008', 'd0000000-0000-4000-8000-000000000001', '22222222-2222-4222-8222-222222222222', 'other.pdf', 'application/pdf', 8000, 'p/8', '2027-03-01 09:00+00', NULL);

CREATE TEMP TABLE o AS SELECT * FROM public.mail_person_files('11111111-1111-4111-8111-111111111111', 'vendor:c0000000-0000-4000-8000-000000000001', false);
CREATE TEMP TABLE s AS SELECT * FROM public.mail_person_files('11111111-1111-4111-8111-111111111111', 'vendor:C0000000-0000-4000-8000-000000000001', true);

-- An owner: every file of this house's letters with V, newest first; the copy's file never; another house's never.
SELECT pg_temp.ok((SELECT string_agg(right(id::text, 1), ',' ORDER BY at DESC, id DESC) FROM o) = '4,3,2,1', 'owner-newest-first');
SELECT pg_temp.ok(NOT EXISTS (SELECT 1 FROM o WHERE id = 'f0000000-0000-4000-8000-000000000005'), 'a-copy-is-not-listed-twice');
SELECT pg_temp.ok(NOT EXISTS (SELECT 1 FROM o WHERE id IN ('f0000000-0000-4000-8000-000000000006', 'f0000000-0000-4000-8000-000000000008')), 'another-house-file-never');
SELECT pg_temp.ok((SELECT count(*) FROM o WHERE id = 'f0000000-0000-4000-8000-000000000002' AND bytes_deleted_at IS NOT NULL) = 1, 'a-file-with-no-house-on-its-row-follows-its-letter-and-says-removed');
SELECT pg_temp.ok((SELECT count(*) FROM o WHERE id = 'f0000000-0000-4000-8000-000000000003' AND letter_direction = 'outbound' AND thread_key = 'gm:v1'
                   AND letter_id = 'a0000000-0000-4000-8000-000000000002' AND letter_at = '2027-02-02 09:00+00') = 1, 'row-carries-its-letter');
-- Staff: the house's draft is withheld, as on the thread page.
SELECT pg_temp.ok((SELECT string_agg(right(id::text, 1), ',' ORDER BY at DESC, id DESC) FROM s) = '3,2,1', 'staff-withheld-draft');
-- Keyset: after the first two, the rest; a tie on time is broken by id.
SELECT pg_temp.ok((SELECT string_agg(right(id::text, 1), ',' ORDER BY at DESC, id DESC) FROM public.mail_person_files('11111111-1111-4111-8111-111111111111', 'vendor:c0000000-0000-4000-8000-000000000001', false, NULL, NULL, 2)) = '4,3', 'page-1');
SELECT pg_temp.ok((SELECT string_agg(right(id::text, 1), ',' ORDER BY at DESC, id DESC) FROM public.mail_person_files('11111111-1111-4111-8111-111111111111', 'vendor:c0000000-0000-4000-8000-000000000001', false, '2027-02-02 09:00+00', 'f0000000-0000-4000-8000-000000000003', 2)) = '2,1', 'page-2');
SELECT pg_temp.ok((SELECT string_agg(right(id::text, 1), ',' ORDER BY at DESC, id DESC) FROM public.mail_person_files('11111111-1111-4111-8111-111111111111', 'vendor:c0000000-0000-4000-8000-000000000001', false, '2027-02-01 09:00+00', 'f0000000-0000-4000-8000-000000000002', 2)) = '1', 'tie-broken-by-id');
SELECT pg_temp.ok((SELECT count(*) FROM public.mail_person_files('11111111-1111-4111-8111-111111111111', 'vendor:c0000000-0000-4000-8000-000000000001', false, NULL, NULL, 5000)) = 4, 'limit-clamped-not-refused');
-- The other house reads its own file of V, and only that.
SELECT pg_temp.ok((SELECT string_agg(right(id::text, 1), ',') FROM public.mail_person_files('22222222-2222-4222-8222-222222222222', 'vendor:c0000000-0000-4000-8000-000000000001', false)) = '8', 'other-house-its-own');
-- A guest: an owner reads; staff, the wrong kind, another house and a bad key read nothing.
SELECT pg_temp.ok((SELECT string_agg(filename, ',') FROM public.mail_person_files('11111111-1111-4111-8111-111111111111', 'guest:Jane@x.example', false)) = 'menu.pdf', 'guest-owner');
SELECT pg_temp.ok((SELECT count(*) FROM public.mail_person_files('11111111-1111-4111-8111-111111111111', 'guest:jane@x.example', true)) = 0, 'guest-staff-nothing');
SELECT pg_temp.ok((SELECT count(*) FROM public.mail_person_files('11111111-1111-4111-8111-111111111111', 'team:jane@x.example', false)) = 0, 'guest-as-team-nothing');
SELECT pg_temp.ok((SELECT count(*) FROM public.mail_person_files('22222222-2222-4222-8222-222222222222', 'guest:jane@x.example', false)) = 0, 'guest-other-house-nothing');
SELECT pg_temp.ok((SELECT count(*) FROM public.mail_person_files('11111111-1111-4111-8111-111111111111', 'vendor:nope', false)) = 0
                  AND (SELECT count(*) FROM public.mail_person_files('11111111-1111-4111-8111-111111111111', NULL, false)) = 0, 'bad-key-nothing');
-- Only the gateway may call it.
SELECT pg_temp.ok(NOT has_function_privilege('authenticated', 'public.mail_person_files(uuid, text, boolean, timestamptz, uuid, integer)', 'EXECUTE')
                  AND NOT has_function_privilege('anon', 'public.mail_person_files(uuid, text, boolean, timestamptz, uuid, integer)', 'EXECUTE')
                  AND has_function_privilege('service_role', 'public.mail_person_files(uuid, text, boolean, timestamptz, uuid, integer)', 'EXECUTE'), 'service-role-only');
rollback;
