-- Thread lists: first words and note-only threads (migration
-- a_thread_list_shows_first_words_and_note_only_threads; r114 mail-r113-3).
-- Run: psql -v ON_ERROR_STOP=1 -f <this file>, against a database built from
-- supabase/migrations. One transaction, rolled back; synthetic rows only.
-- Each check raises 'FAIL <id>' or notices 'PASS <id>'.
begin;
ALTER TABLE public.procurement_conversations DROP CONSTRAINT IF EXISTS procurement_conversations_order_id_fkey,
  DROP CONSTRAINT IF EXISTS procurement_conversations_provider_id_fkey,
  DROP CONSTRAINT IF EXISTS procurement_conversations_restaurant_id_fkey,
  DROP CONSTRAINT IF EXISTS procurement_conversations_send_requested_by_fkey;
ALTER TABLE public.mail_thread_notes DROP CONSTRAINT IF EXISTS mail_thread_notes_restaurant_id_fkey;
CREATE OR REPLACE FUNCTION pg_temp.ok(cond boolean, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF cond IS NOT TRUE THEN RAISE EXCEPTION 'FAIL %', label; END IF; RAISE NOTICE 'PASS %', label; END $$;

-- House H (1111...), vendor V1 (c...01):
--   gm:a  subject "Order 12", one letter at 11:00
--   gm:b  no subject: an owner-only HOUSE_DRAFT at 08:00, then a received letter at 09:00
--         whose text has folded whitespace and runs past 80 characters, then one at 10:00
-- Guest g1 in H: gm:g, no subject, "Table   for two\nplease" at 09:30.
-- House H2 (2222...) holds a vendor V1 letter of its own.
INSERT INTO public.procurement_conversations
  (id, restaurant_id, provider_id, kind, from_address, direction, channel, message_text, status, thread_key, received_at, sent_at, created_at, email_headers) VALUES
  ('a0000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'c0000000-0000-4000-8000-000000000001', 'vendor', 'v1@v.example', 'inbound', 'email', 'Prices for the week', 'RECEIVED', 'gm:a', '2027-01-05 11:00+00', NULL, '2027-01-05 11:00+00', '{"subject":"Order 12"}'),
  ('a0000000-0000-4000-8000-000000000002', '11111111-1111-4111-8111-111111111111', 'c0000000-0000-4000-8000-000000000001', 'vendor', NULL, 'outbound', 'email', 'Draft words first', 'HOUSE_DRAFT', 'gm:b', NULL, NULL, '2027-01-05 08:00+00', '{}'),
  ('a0000000-0000-4000-8000-000000000003', '11111111-1111-4111-8111-111111111111', 'c0000000-0000-4000-8000-000000000001', 'vendor', 'v1@v.example', 'inbound', 'email', E'  Hello\n\n   there\tfriend, ' || repeat('x', 100), 'RECEIVED', 'gm:b', '2027-01-05 09:00+00', NULL, '2027-01-05 09:00+00', '{}'),
  ('a0000000-0000-4000-8000-000000000004', '11111111-1111-4111-8111-111111111111', 'c0000000-0000-4000-8000-000000000001', 'vendor', 'v1@v.example', 'inbound', 'email', 'Later words', 'RECEIVED', 'gm:b', '2027-01-05 10:00+00', NULL, '2027-01-05 10:00+00', '{}'),
  ('b0000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', NULL, 'guest', 'g1@x.example', 'inbound', 'email', E'Table   for two\nplease', 'DELIVERED', 'gm:g', '2027-01-05 09:30+00', NULL, '2027-01-05 09:30+00', '{}'),
  ('d0000000-0000-4000-8000-000000000001', '22222222-2222-4222-8222-222222222222', 'c0000000-0000-4000-8000-000000000001', 'vendor', 'v1@v.example', 'inbound', 'email', 'Other house', 'RECEIVED', 'gm:h2', '2027-01-05 12:00+00', NULL, '2027-01-05 12:00+00', '{}');

INSERT INTO public.mail_thread_notes (restaurant_id, person_key, thread_key, body, written_by, created_at, deleted_at) VALUES
  -- a live note on a key with no letters: the note-only thread, newest of all
  ('11111111-1111-4111-8111-111111111111', 'vendor:c0000000-0000-4000-8000-000000000001', 'gm:n', 'Call them Monday', 'e0000000-0000-4000-8000-000000000001', '2027-01-06 09:00+00', NULL),
  ('11111111-1111-4111-8111-111111111111', 'vendor:c0000000-0000-4000-8000-000000000001', 'gm:n', 'Called', 'e0000000-0000-4000-8000-000000000001', '2027-01-06 10:00+00', NULL),
  -- a note on a thread that has letters: never a second row
  ('11111111-1111-4111-8111-111111111111', 'vendor:c0000000-0000-4000-8000-000000000001', 'gm:a', 'Credit promised', 'e0000000-0000-4000-8000-000000000001', '2027-01-07 09:00+00', NULL),
  -- a deleted note: never listed
  ('11111111-1111-4111-8111-111111111111', 'vendor:c0000000-0000-4000-8000-000000000001', 'gm:d', 'Gone', 'e0000000-0000-4000-8000-000000000001', '2027-01-06 08:00+00', '2027-01-06 08:30+00'),
  -- the same person in another house, and another vendor in this house: never V1's in H
  ('22222222-2222-4222-8222-222222222222', 'vendor:c0000000-0000-4000-8000-000000000001', 'gm:x', 'Theirs', 'e0000000-0000-4000-8000-000000000001', '2027-01-08 09:00+00', NULL),
  ('11111111-1111-4111-8111-111111111111', 'vendor:c0000000-0000-4000-8000-000000000002', 'gm:y', 'Not V1', 'e0000000-0000-4000-8000-000000000001', '2027-01-08 09:00+00', NULL),
  -- the guest: a note-only key here, and one in the other house
  ('11111111-1111-4111-8111-111111111111', 'guest:g1@x.example', 'gm:gn', 'Wants the window', 'e0000000-0000-4000-8000-000000000001', '2027-01-06 09:00+00', NULL),
  ('22222222-2222-4222-8222-222222222222', 'guest:g1@x.example', 'gm:gx', 'Theirs', 'e0000000-0000-4000-8000-000000000001', '2027-01-08 09:00+00', NULL);

-- T1 owner view: the note-only thread first (its newest note), then gm:a, then gm:b; nothing else.
SELECT pg_temp.ok((SELECT string_agg(thread_key, ',' ORDER BY last_at DESC, thread_key)
                   FROM public.list_mail_threads('11111111-1111-4111-8111-111111111111', 'c0000000-0000-4000-8000-000000000001', false)) =
                  'gm:n,gm:a,gm:b', 'T1 owner lists the note-only key once, newest first');
SELECT pg_temp.ok((SELECT notes_only AND message_count = 0 AND letter_count = 0 AND last_direction IS NULL
                          AND waiting IS FALSE AND subject IS NULL AND first_words IS NULL
                          AND last_at = '2027-01-06 10:00+00'
                   FROM public.list_mail_threads('11111111-1111-4111-8111-111111111111', 'c0000000-0000-4000-8000-000000000001', false)
                   WHERE thread_key = 'gm:n'), 'T2 a note-only row has no letters and its newest note''s time');
SELECT pg_temp.ok((SELECT count(*) FILTER (WHERE notes_only) FROM public.list_mail_threads(
                     '11111111-1111-4111-8111-111111111111', 'c0000000-0000-4000-8000-000000000001', false)) = 1,
                  'T3 only gm:n is note-only (gm:a has letters, gm:d is deleted)');

-- T4 staff (withheld): no note-only row at all.
SELECT pg_temp.ok((SELECT string_agg(thread_key, ',' ORDER BY last_at DESC)
                   FROM public.list_mail_threads('11111111-1111-4111-8111-111111111111', 'c0000000-0000-4000-8000-000000000001', true)) =
                  'gm:a,gm:b', 'T4 staff never get a note-only row');

-- T5 first words: folded, 80 at most; NULL where there is a subject.
SELECT pg_temp.ok((SELECT first_words FROM public.list_mail_threads('11111111-1111-4111-8111-111111111111', 'c0000000-0000-4000-8000-000000000001', true)
                   WHERE thread_key = 'gm:b') = left('Hello there friend, ' || repeat('x', 100), 80),
                  'T5 staff: the first readable letter''s words, folded to 80');
SELECT pg_temp.ok((SELECT first_words FROM public.list_mail_threads('11111111-1111-4111-8111-111111111111', 'c0000000-0000-4000-8000-000000000001', false)
                   WHERE thread_key = 'gm:b') = 'Draft words first',
                  'T6 owner: the draft is the first letter they may read');
SELECT pg_temp.ok((SELECT first_words IS NULL FROM public.list_mail_threads('11111111-1111-4111-8111-111111111111', 'c0000000-0000-4000-8000-000000000001', false)
                   WHERE thread_key = 'gm:a'), 'T7 a thread with a subject has no first words');

-- T8 keyset paging walks through the note-only row.
SELECT pg_temp.ok((SELECT string_agg(thread_key, ',') FROM public.list_mail_threads('11111111-1111-4111-8111-111111111111', 'c0000000-0000-4000-8000-000000000001', false,
                     p_limit => 1)) = 'gm:n', 'T8 a page of one is the note-only key');
SELECT pg_temp.ok((SELECT string_agg(thread_key, ',') FROM public.list_mail_threads('11111111-1111-4111-8111-111111111111', 'c0000000-0000-4000-8000-000000000001', false,
                     p_after_at => '2027-01-06 10:00+00', p_after_key => 'gm:n', p_limit => 1)) = 'gm:a', 'T9 the next page is gm:a');

-- T10 the other house: its own letter only, and its own note-only key.
SELECT pg_temp.ok((SELECT string_agg(thread_key, ',' ORDER BY last_at DESC)
                   FROM public.list_mail_threads('22222222-2222-4222-8222-222222222222', 'c0000000-0000-4000-8000-000000000001', false)) =
                  'gm:x,gm:h2', 'T10 house H2 lists only its own keys');

-- Guest list.
SELECT pg_temp.ok((SELECT string_agg(thread_key || ':' || notes_only::text, ',' ORDER BY last_at DESC)
                   FROM public.list_mail_threads_other('11111111-1111-4111-8111-111111111111', 'guest', 'g1@x.example', false)) =
                  'gm:gn:true,gm:g:false', 'G1 owner: the guest''s note-only key, then the letter thread');
SELECT pg_temp.ok((SELECT first_words FROM public.list_mail_threads_other('11111111-1111-4111-8111-111111111111', 'guest', 'g1@x.example', false)
                   WHERE thread_key = 'gm:g') = 'Table for two please', 'G2 guest thread''s first words, folded');
SELECT pg_temp.ok((SELECT count(*) FROM public.list_mail_threads_other('11111111-1111-4111-8111-111111111111', 'guest', 'g1@x.example', true)) = 0,
                  'G3 a withheld caller gets no guest row, note-only or not');
SELECT pg_temp.ok((SELECT string_agg(thread_key, ',') FROM public.list_mail_threads_other('22222222-2222-4222-8222-222222222222', 'guest', 'g1@x.example', false)) = 'gm:gx',
                  'G4 house H2 lists only its own guest note');

-- Grants: service_role only.
SELECT pg_temp.ok(NOT has_function_privilege('authenticated', 'public.list_mail_threads(uuid, uuid, boolean, timestamp with time zone, text, integer)', 'EXECUTE')
              AND NOT has_function_privilege('anon', 'public.list_mail_threads_other(uuid, text, text, boolean, timestamp with time zone, text, integer)', 'EXECUTE')
              AND has_function_privilege('service_role', 'public.list_mail_threads_other(uuid, text, text, boolean, timestamp with time zone, text, integer)', 'EXECUTE'),
                  'GR service_role only');
rollback;
