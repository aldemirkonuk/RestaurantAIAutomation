-- Clear many waiting people at once (r114 mail-gap g4): mail_people_mark_no_reply / _unmark_.
-- Run: psql -v ON_ERROR_STOP=1 -f <this file>, against a database built from supabase/migrations.
-- One transaction, rolled back; synthetic rows only.
begin;
ALTER TABLE public.procurement_conversations DROP CONSTRAINT IF EXISTS procurement_conversations_order_id_fkey,
  DROP CONSTRAINT IF EXISTS procurement_conversations_provider_id_fkey,
  DROP CONSTRAINT IF EXISTS procurement_conversations_restaurant_id_fkey,
  DROP CONSTRAINT IF EXISTS procurement_conversations_send_requested_by_fkey;
ALTER TABLE public.mail_letter_no_reply_marks DROP CONSTRAINT IF EXISTS mail_letter_no_reply_marks_restaurant_id_fkey;
ALTER TABLE public.mail_thread_snoozes DROP CONSTRAINT IF EXISTS mail_thread_snoozes_restaurant_id_fkey,
  DROP CONSTRAINT IF EXISTS mail_thread_snoozes_provider_id_fkey;
CREATE OR REPLACE FUNCTION pg_temp.ok(cond boolean, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF cond IS NOT TRUE THEN RAISE EXCEPTION 'FAIL %', label; END IF; RAISE NOTICE 'PASS %', label; END $$;
-- house A = 7b..01, house B = 7b..02; vendors 7c..0N; thread key given.
CREATE OR REPLACE FUNCTION pg_temp.letter(p_house uuid, p_pid uuid, p_thread text, p_dir text, p_status text, p_ago interval, p_id uuid DEFAULT gen_random_uuid())
RETURNS uuid LANGUAGE sql AS $$
  INSERT INTO public.procurement_conversations
    (id, restaurant_id, provider_id, kind, from_address, direction, channel, message_text, status, thread_key,
     sent_at, received_at, created_at, email_headers)
  VALUES (p_id, p_house, p_pid, 'vendor', 'v@v.example', p_dir, 'email', 'words', p_status, p_thread,
          CASE WHEN p_dir = 'outbound' AND p_status IN ('SENT', 'AUTO_SENT') THEN now() - p_ago END,
          CASE WHEN p_dir = 'inbound' THEN now() - p_ago END, now() - p_ago, '{}'::jsonb)
  RETURNING id $$;
CREATE OR REPLACE FUNCTION pg_temp.waiting(p_house uuid, p_pid uuid) RETURNS bigint LANGUAGE sql AS $$
  SELECT count(*) FROM public.mail_thread_states(p_house, false, p_pid) WHERE waiting $$;

-- V1 (house A): two waiting threads (t1 has two letters in), one answered (t3), one put off (t4)
SELECT pg_temp.letter('7b000000-0000-4000-8000-000000000001', '7c000000-0000-4000-8000-000000000001', 'gm:t1', 'inbound', 'RECEIVED', interval '3 days', '7d000000-0000-4000-8000-000000000011');
SELECT pg_temp.letter('7b000000-0000-4000-8000-000000000001', '7c000000-0000-4000-8000-000000000001', 'gm:t1', 'inbound', 'RECEIVED', interval '2 days', '7d000000-0000-4000-8000-000000000012');
SELECT pg_temp.letter('7b000000-0000-4000-8000-000000000001', '7c000000-0000-4000-8000-000000000001', 'gm:t2', 'inbound', 'RECEIVED', interval '2 days', '7d000000-0000-4000-8000-000000000021');
SELECT pg_temp.letter('7b000000-0000-4000-8000-000000000001', '7c000000-0000-4000-8000-000000000001', 'gm:t3', 'inbound', 'RECEIVED', interval '3 days', '7d000000-0000-4000-8000-000000000031');
SELECT pg_temp.letter('7b000000-0000-4000-8000-000000000001', '7c000000-0000-4000-8000-000000000001', 'gm:t3', 'outbound', 'SENT', interval '1 day', '7d000000-0000-4000-8000-000000000032');
SELECT pg_temp.letter('7b000000-0000-4000-8000-000000000001', '7c000000-0000-4000-8000-000000000001', 'gm:t4', 'inbound', 'RECEIVED', interval '2 days', '7d000000-0000-4000-8000-000000000041');
INSERT INTO public.mail_thread_snoozes (restaurant_id, provider_id, thread_key, until, known_in_at, set_at)
VALUES ('7b000000-0000-4000-8000-000000000001', '7c000000-0000-4000-8000-000000000001', 'gm:t4', now() + interval '1 day', now() - interval '2 days', now() - interval '1 hour');
-- V2 (house A): one waiting thread. V3 (house A): waiting, NOT named.
SELECT pg_temp.letter('7b000000-0000-4000-8000-000000000001', '7c000000-0000-4000-8000-000000000002', 'gm:v2', 'inbound', 'RECEIVED', interval '1 day', '7d000000-0000-4000-8000-000000000051');
SELECT pg_temp.letter('7b000000-0000-4000-8000-000000000001', '7c000000-0000-4000-8000-000000000003', 'gm:v3', 'inbound', 'RECEIVED', interval '1 day', '7d000000-0000-4000-8000-000000000061');
-- House B holds a waiting letter of the SAME vendor V1.
SELECT pg_temp.letter('7b000000-0000-4000-8000-000000000002', '7c000000-0000-4000-8000-000000000001', 'gm:b1', 'inbound', 'RECEIVED', interval '1 day', '7d000000-0000-4000-8000-000000000071');
-- V4 (house A): 1,100 waiting threads, past PostgREST's 1000-row cap.
SELECT pg_temp.letter('7b000000-0000-4000-8000-000000000001', '7c000000-0000-4000-8000-000000000004', 'gm:many' || g, 'inbound', 'RECEIVED', interval '1 hour' + g * interval '1 second')
FROM generate_series(1, 1100) g;

SELECT pg_temp.ok(pg_temp.waiting('7b000000-0000-4000-8000-000000000001', '7c000000-0000-4000-8000-000000000001') = 2, 'M0-v1-waits-on-two-threads-before');
SELECT pg_temp.ok(pg_temp.waiting('7b000000-0000-4000-8000-000000000001', '7c000000-0000-4000-8000-000000000004') = 1100, 'M0-v4-waits-on-1100-threads-before');

CREATE TEMP TABLE got AS SELECT public.mail_people_mark_no_reply(
  '7b000000-0000-4000-8000-000000000001',
  ARRAY['7c000000-0000-4000-8000-000000000001', '7c000000-0000-4000-8000-000000000002',
        '7c000000-0000-4000-8000-000000000004', '7c000000-0000-4000-8000-000000000001']::uuid[],
  'd0000000-0000-4000-8000-0000000000aa') AS j;

SELECT pg_temp.ok((SELECT j->'7c000000-0000-4000-8000-000000000001' FROM got)
  = '["7d000000-0000-4000-8000-000000000012", "7d000000-0000-4000-8000-000000000021"]'::jsonb,
  'M1-v1-marks-the-newest-letter-of-each-waiting-thread-only');
SELECT pg_temp.ok((SELECT j->'7c000000-0000-4000-8000-000000000002' FROM got) = '["7d000000-0000-4000-8000-000000000051"]'::jsonb, 'M1-v2-marked');
SELECT pg_temp.ok(pg_temp.waiting('7b000000-0000-4000-8000-000000000001', '7c000000-0000-4000-8000-000000000001') = 0
  AND pg_temp.waiting('7b000000-0000-4000-8000-000000000001', '7c000000-0000-4000-8000-000000000002') = 0, 'M2-named-people-no-longer-wait');
SELECT pg_temp.ok(NOT EXISTS (SELECT 1 FROM public.mail_letter_no_reply_marks WHERE conversation_id IN
  ('7d000000-0000-4000-8000-000000000031', '7d000000-0000-4000-8000-000000000032', '7d000000-0000-4000-8000-000000000041')), 'M3-answered-and-put-off-threads-untouched');
SELECT pg_temp.ok(pg_temp.waiting('7b000000-0000-4000-8000-000000000001', '7c000000-0000-4000-8000-000000000003') = 1, 'M4-a-person-not-named-still-waits');
SELECT pg_temp.ok(pg_temp.waiting('7b000000-0000-4000-8000-000000000002', '7c000000-0000-4000-8000-000000000001') = 1
  AND NOT EXISTS (SELECT 1 FROM public.mail_letter_no_reply_marks WHERE conversation_id = '7d000000-0000-4000-8000-000000000071'), 'M5-another-house-letter-of-the-same-vendor-untouched');
SELECT pg_temp.ok(jsonb_array_length((SELECT j->'7c000000-0000-4000-8000-000000000004' FROM got)) = 1100
  AND pg_temp.waiting('7b000000-0000-4000-8000-000000000001', '7c000000-0000-4000-8000-000000000004') = 0, 'M6-past-the-1000-cap-every-thread-marked-and-every-id-returned');
SELECT pg_temp.ok((SELECT count(*) FROM public.mail_letter_no_reply_marks WHERE marked_by = 'd0000000-0000-4000-8000-0000000000aa') = 1103, 'M7-marked-by-is-kept');

-- saying it again marks nothing new
SELECT pg_temp.ok(public.mail_people_mark_no_reply('7b000000-0000-4000-8000-000000000001', ARRAY['7c000000-0000-4000-8000-000000000001']::uuid[]) = '{}'::jsonb, 'M8-again-marks-nothing');
-- a letter that arrives after still waits
SELECT pg_temp.letter('7b000000-0000-4000-8000-000000000001', '7c000000-0000-4000-8000-000000000001', 'gm:t2', 'inbound', 'RECEIVED', interval '1 second', '7d000000-0000-4000-8000-000000000022');
SELECT pg_temp.ok(pg_temp.waiting('7b000000-0000-4000-8000-000000000001', '7c000000-0000-4000-8000-000000000001') = 1, 'M9-a-later-letter-waits-again');

-- more than 50 named is refused
DO $$ BEGIN
  PERFORM public.mail_people_mark_no_reply('7b000000-0000-4000-8000-000000000001', array_fill('7c000000-0000-4000-8000-000000000001'::uuid, ARRAY[51]));
  RAISE EXCEPTION 'FAIL M10-51-names-refused';
EXCEPTION WHEN SQLSTATE '22023' THEN RAISE NOTICE 'PASS M10-51-names-refused'; END $$;

-- Undo: a mark made one by one in house B, and one made before in house A, stay
SELECT public.mail_letter_mark_no_reply('7b000000-0000-4000-8000-000000000002', '7d000000-0000-4000-8000-000000000071');
SELECT public.mail_letter_mark_no_reply('7b000000-0000-4000-8000-000000000001', '7d000000-0000-4000-8000-000000000061');
CREATE TEMP TABLE undone AS SELECT public.mail_people_unmark_no_reply('7b000000-0000-4000-8000-000000000001',
  ARRAY['7d000000-0000-4000-8000-000000000012', '7d000000-0000-4000-8000-000000000021', '7d000000-0000-4000-8000-000000000051',
        '7d000000-0000-4000-8000-000000000071']::uuid[]) AS j;
SELECT pg_temp.ok((SELECT j FROM undone) = '["7d000000-0000-4000-8000-000000000012", "7d000000-0000-4000-8000-000000000021", "7d000000-0000-4000-8000-000000000051"]'::jsonb, 'U1-undo-returns-what-it-took-back');
SELECT pg_temp.ok(EXISTS (SELECT 1 FROM public.mail_letter_no_reply_marks WHERE conversation_id = '7d000000-0000-4000-8000-000000000071'), 'U2-another-house-mark-is-never-taken-back');
SELECT pg_temp.ok(EXISTS (SELECT 1 FROM public.mail_letter_no_reply_marks WHERE conversation_id = '7d000000-0000-4000-8000-000000000061'), 'U3-a-mark-not-named-stays');
SELECT pg_temp.ok(pg_temp.waiting('7b000000-0000-4000-8000-000000000001', '7c000000-0000-4000-8000-000000000002') = 1, 'U4-undone-person-waits-again');
SELECT pg_temp.ok(pg_temp.waiting('7b000000-0000-4000-8000-000000000001', '7c000000-0000-4000-8000-000000000004') = 0, 'U5-ids-not-named-in-undo-stay-marked');
-- grants: the browser's keys cannot call either
SELECT pg_temp.ok(NOT has_function_privilege('authenticated', 'public.mail_people_mark_no_reply(uuid, uuid[], uuid)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.mail_people_unmark_no_reply(uuid, uuid[])', 'EXECUTE'), 'G1-service-role-only');
rollback;
