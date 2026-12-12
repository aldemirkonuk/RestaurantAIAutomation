-- "Mia is writing a reply" (r114 mail-gap g3): mail_thread_writing_beat / _stop / mail_thread_writers_now.
-- Run: psql -v ON_ERROR_STOP=1 -f <this file>, against a database built from supabase/migrations.
-- One transaction, rolled back; synthetic rows only. now() is fixed inside it, so ages are written directly.
begin;
ALTER TABLE public.mail_thread_writers DROP CONSTRAINT IF EXISTS mail_thread_writers_restaurant_id_fkey;
CREATE OR REPLACE FUNCTION pg_temp.ok(cond boolean, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF cond IS NOT TRUE THEN RAISE EXCEPTION 'FAIL %', label; END IF; RAISE NOTICE 'PASS %', label; END $$;
-- house A 81..01, house B 81..02; Mia 82..01, Ali 82..02, Ece 82..03
SELECT pg_temp.ok(public.mail_thread_writing_beat('81000000-0000-4000-8000-000000000001', 'gm:t1', 'vendor:00000000-0000-4000-8000-0000000000a1', '82000000-0000-4000-8000-000000000001') = now(), 'W1-a-first-beat-starts-a-sitting-now');
SELECT pg_temp.ok((SELECT count(*) FROM public.mail_thread_writers_now('81000000-0000-4000-8000-000000000001', 'gm:t1', 'vendor:00000000-0000-4000-8000-0000000000a1', '82000000-0000-4000-8000-000000000002')) = 1, 'W2-ali-sees-mia');
SELECT pg_temp.ok((SELECT count(*) FROM public.mail_thread_writers_now('81000000-0000-4000-8000-000000000001', 'gm:t1', 'vendor:00000000-0000-4000-8000-0000000000a1', '82000000-0000-4000-8000-000000000001')) = 0, 'W3-mia-never-sees-herself');
SELECT pg_temp.ok((SELECT count(*) FROM public.mail_thread_writers_now('81000000-0000-4000-8000-000000000002', 'gm:t1', 'vendor:00000000-0000-4000-8000-0000000000a1', '82000000-0000-4000-8000-000000000002')) = 0, 'W4-another-house-never-sees-her');
SELECT pg_temp.ok((SELECT count(*) FROM public.mail_thread_writers_now('81000000-0000-4000-8000-000000000001', 'gm:t2', 'vendor:00000000-0000-4000-8000-0000000000a1', '82000000-0000-4000-8000-000000000002')) = 0, 'W5-another-thread-never');
-- a beat 44 s old still shows; 46 s old does not
UPDATE public.mail_thread_writers SET at = now() - interval '44 seconds', since = now() - interval '5 minutes';
SELECT pg_temp.ok((SELECT count(*) FROM public.mail_thread_writers_now('81000000-0000-4000-8000-000000000001', 'gm:t1', 'vendor:00000000-0000-4000-8000-0000000000a1', '82000000-0000-4000-8000-000000000002')) = 1, 'W6-44s-still-writing');
-- a beat inside 45 s keeps the sitting's start
SELECT pg_temp.ok(public.mail_thread_writing_beat('81000000-0000-4000-8000-000000000001', 'gm:t1', 'vendor:00000000-0000-4000-8000-0000000000a1', '82000000-0000-4000-8000-000000000001') = now() - interval '5 minutes', 'W7-a-beat-keeps-since');
UPDATE public.mail_thread_writers SET at = now() - interval '46 seconds';
SELECT pg_temp.ok((SELECT count(*) FROM public.mail_thread_writers_now('81000000-0000-4000-8000-000000000001', 'gm:t1', 'vendor:00000000-0000-4000-8000-0000000000a1', '82000000-0000-4000-8000-000000000002')) = 0, 'W8-46s-is-gone');
-- after more than 45 s of silence a beat starts a new sitting
SELECT pg_temp.ok(public.mail_thread_writing_beat('81000000-0000-4000-8000-000000000001', 'gm:t1', 'vendor:00000000-0000-4000-8000-0000000000a1', '82000000-0000-4000-8000-000000000001') = now(), 'W9-silence-starts-a-new-sitting');
-- stop ends it at once
SELECT pg_temp.ok(public.mail_thread_writing_stop('81000000-0000-4000-8000-000000000001', 'gm:t1', 'vendor:00000000-0000-4000-8000-0000000000a1', '82000000-0000-4000-8000-000000000001'), 'W10-stop-says-it-ended');
SELECT pg_temp.ok((SELECT count(*) FROM public.mail_thread_writers_now('81000000-0000-4000-8000-000000000001', 'gm:t1', 'vendor:00000000-0000-4000-8000-0000000000a1', '82000000-0000-4000-8000-000000000002')) = 0, 'W11-after-stop-nobody');
-- another house's stop never ends this house's sitting
SELECT public.mail_thread_writing_beat('81000000-0000-4000-8000-000000000001', 'gm:t1', 'vendor:00000000-0000-4000-8000-0000000000a1', '82000000-0000-4000-8000-000000000001');
SELECT pg_temp.ok(NOT public.mail_thread_writing_stop('81000000-0000-4000-8000-000000000002', 'gm:t1', 'vendor:00000000-0000-4000-8000-0000000000a1', '82000000-0000-4000-8000-000000000001')
  AND (SELECT count(*) FROM public.mail_thread_writers WHERE restaurant_id = '81000000-0000-4000-8000-000000000001') = 1, 'W12-another-house-stop-is-nothing');
-- two writers, oldest sitting first
SELECT public.mail_thread_writing_beat('81000000-0000-4000-8000-000000000001', 'gm:t1', 'vendor:00000000-0000-4000-8000-0000000000a1', '82000000-0000-4000-8000-000000000003');
UPDATE public.mail_thread_writers SET since = now() - interval '2 minutes' WHERE user_id = '82000000-0000-4000-8000-000000000003';
SELECT pg_temp.ok(ARRAY(SELECT user_id FROM public.mail_thread_writers_now('81000000-0000-4000-8000-000000000001', 'gm:t1', 'vendor:00000000-0000-4000-8000-0000000000a1', '82000000-0000-4000-8000-000000000002'))
  = ARRAY['82000000-0000-4000-8000-000000000003', '82000000-0000-4000-8000-000000000001']::uuid[], 'W13-oldest-sitting-first');
-- a beat clears this house's rows older than an hour, never another house's
INSERT INTO public.mail_thread_writers (restaurant_id, thread_key, person_key, user_id, since, at) VALUES
  ('81000000-0000-4000-8000-000000000001', 'gm:old', 'vendor:00000000-0000-4000-8000-0000000000a1', '82000000-0000-4000-8000-000000000002', now() - interval '3 hours', now() - interval '61 minutes'),
  ('81000000-0000-4000-8000-000000000002', 'gm:old', 'vendor:00000000-0000-4000-8000-0000000000a1', '82000000-0000-4000-8000-000000000002', now() - interval '3 hours', now() - interval '61 minutes');
SELECT public.mail_thread_writing_beat('81000000-0000-4000-8000-000000000001', 'gm:t1', 'vendor:00000000-0000-4000-8000-0000000000a1', '82000000-0000-4000-8000-000000000001');
SELECT pg_temp.ok(NOT EXISTS (SELECT 1 FROM public.mail_thread_writers WHERE restaurant_id = '81000000-0000-4000-8000-000000000001' AND thread_key = 'gm:old')
  AND EXISTS (SELECT 1 FROM public.mail_thread_writers WHERE restaurant_id = '81000000-0000-4000-8000-000000000002' AND thread_key = 'gm:old'), 'W14-hour-old-rows-of-this-house-cleared');
-- one key sent to two vendors is two threads: Mia on vendor A's is not on vendor B's
SELECT public.mail_thread_writing_beat('81000000-0000-4000-8000-000000000001', 'gm:t1', 'vendor:00000000-0000-4000-8000-0000000000a1', '82000000-0000-4000-8000-000000000001');
SELECT pg_temp.ok((SELECT count(*) FROM public.mail_thread_writers_now('81000000-0000-4000-8000-000000000001', 'gm:t1', 'vendor:00000000-0000-4000-8000-0000000000b2', '82000000-0000-4000-8000-000000000002')) = 0
  AND NOT public.mail_thread_writing_stop('81000000-0000-4000-8000-000000000001', 'gm:t1', 'vendor:00000000-0000-4000-8000-0000000000b2', '82000000-0000-4000-8000-000000000001'), 'W16-another-person-same-key-is-another-thread');
DO $$ BEGIN
  PERFORM public.mail_thread_writing_beat('81000000-0000-4000-8000-000000000001', 'gm:t1', ' ', '82000000-0000-4000-8000-000000000001');
  RAISE EXCEPTION 'FAIL W17-blank-person-refused';
EXCEPTION WHEN SQLSTATE '22023' THEN RAISE NOTICE 'PASS W17-blank-person-refused'; END $$;
DO $$ BEGIN
  PERFORM public.mail_thread_writing_beat('81000000-0000-4000-8000-000000000001', '  ', 'vendor:00000000-0000-4000-8000-0000000000a1', '82000000-0000-4000-8000-000000000001');
  RAISE EXCEPTION 'FAIL W15-blank-key-refused';
EXCEPTION WHEN SQLSTATE '22023' THEN RAISE NOTICE 'PASS W15-blank-key-refused'; END $$;
SELECT pg_temp.ok(NOT has_function_privilege('authenticated', 'public.mail_thread_writers_now(uuid, text, text, uuid)', 'EXECUTE')
  AND NOT has_table_privilege('authenticated', 'public.mail_thread_writers', 'SELECT')
  AND NOT has_table_privilege('anon', 'public.mail_thread_writers', 'SELECT'), 'G1-service-role-only');
rollback;
