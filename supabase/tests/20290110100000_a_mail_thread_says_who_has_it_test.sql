-- A Mail thread says who has it (migration a_mail_thread_says_who_has_it;
-- r111 mail-gap g2).
--
-- Run against a database built from supabase/migrations:
--   psql -v ON_ERROR_STOP=1 -f <this file>
-- Everything it writes is inside one transaction that is ROLLED BACK at the
-- end. Each check raises 'FAIL <id>' or notices 'PASS <id>'; the run stops at
-- the first failure. The house foreign key is dropped inside the transaction
-- so the rows need no house; the rollback restores it.
--
-- Fidelity: run as a superuser with no RLS; synthetic rows only.

\set ON_ERROR_STOP 1
begin;

ALTER TABLE public.mail_thread_holders DROP CONSTRAINT IF EXISTS mail_thread_holders_restaurant_id_fkey;

CREATE OR REPLACE FUNCTION pg_temp.ok(cond boolean, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF cond IS NOT TRUE THEN RAISE EXCEPTION 'FAIL %', label; END IF; RAISE NOTICE 'PASS %', label; END $$;

-- House H, person vendor:V, thread t:one. Ayşe (A) and Deniz (D) are managers.
\set h '''11111111-1111-4111-8111-111111111111'''
\set other '''22222222-2222-4222-8222-222222222222'''
\set pk '''vendor:c0000000-0000-4000-8000-000000000001'''
\set a '''aaaaaaaa-0000-4000-8000-000000000001'''
\set d '''aaaaaaaa-0000-4000-8000-000000000002'''

-- T1 nobody has it: the caller takes it.
SELECT pg_temp.ok(t.taken AND t.held_by = :a::uuid, 'T1 an untaken thread is taken')
FROM public.mail_thread_take(:h::uuid, :pk, 't:one', :a::uuid) t;

-- T2 someone else has it: nothing changes, and the row that stands comes back.
SELECT pg_temp.ok(NOT t.taken AND t.held_by = :a::uuid, 'T2 a thread Ayşe has is not taken from her without a take-over')
FROM public.mail_thread_take(:h::uuid, :pk, 't:one', :d::uuid) t;
SELECT pg_temp.ok((SELECT held_by FROM public.mail_thread_holders
                   WHERE restaurant_id = :h::uuid AND person_key = :pk AND thread_key = 't:one') = :a::uuid,
                  'T2b the refused take changed nothing');

-- T3 the holder taking it again keeps it, and keeps the time she first took it.
UPDATE public.mail_thread_holders SET held_at = '2027-01-05 09:00+00'
 WHERE restaurant_id = :h::uuid AND person_key = :pk AND thread_key = 't:one';
SELECT pg_temp.ok(t.taken AND t.held_at = '2027-01-05 09:00+00'::timestamptz, 'T3 taking it again keeps the first time')
FROM public.mail_thread_take(:h::uuid, :pk, 't:one', :a::uuid) t;

-- T4x a take-over that names nobody, or somebody who does not have it, moves nothing.
SELECT pg_temp.ok(NOT t.taken AND t.held_by = :a::uuid, 'T4x a take-over with no expected holder changes nothing')
FROM public.mail_thread_take(:h::uuid, :pk, 't:one', :d::uuid, true) t;
SELECT pg_temp.ok(NOT t.taken AND t.held_by = :a::uuid, 'T4y a take-over from a stale holder changes nothing, and says who has it now')
FROM public.mail_thread_take(:h::uuid, :pk, 't:one', :d::uuid, true, :d::uuid) t;

-- T4 a take-over from the holder it was shown moves it, with a new time.
SELECT pg_temp.ok(t.taken AND t.held_by = :d::uuid AND t.held_at <> '2027-01-05 09:00+00'::timestamptz,
                  'T4 a take-over gives it to Deniz')
FROM public.mail_thread_take(:h::uuid, :pk, 't:one', :d::uuid, true, :a::uuid) t;

-- T4z the second of two take-overs from the same holder loses: Ayşe was shown Ayşe, Deniz won.
SELECT pg_temp.ok(NOT t.taken AND t.held_by = :d::uuid, 'T4z the second take-over from Ayşe loses to Deniz')
FROM public.mail_thread_take(:h::uuid, :pk, 't:one', :a::uuid, true, :a::uuid) t;
SELECT pg_temp.ok((SELECT count(*) FROM public.mail_thread_holders WHERE restaurant_id = :h::uuid) = 1,
                  'T4b one row per thread');

-- T5 the same person and thread in another house is another row.
SELECT pg_temp.ok(t.taken AND t.held_by = :a::uuid, 'T5 another house keeps its own holder')
FROM public.mail_thread_take(:other::uuid, :pk, 't:one', :a::uuid) t;
SELECT pg_temp.ok((SELECT held_by FROM public.mail_thread_holders
                   WHERE restaurant_id = :h::uuid AND person_key = :pk AND thread_key = 't:one') = :d::uuid,
                  'T5b this house''s holder is untouched');

-- T6 team and guest keys are kept; anything else is refused.
SELECT pg_temp.ok(t.taken, 'T6 a guest thread is taken')
FROM public.mail_thread_take(:h::uuid, 'guest:jane@example.com', 't:g', :a::uuid) t;
DO $$
BEGIN
  BEGIN
    PERFORM * FROM public.mail_thread_take('11111111-1111-4111-8111-111111111111', 'vendor:null', 't:x',
                                           'aaaaaaaa-0000-4000-8000-000000000001');
    RAISE EXCEPTION 'FAIL T6b a malformed person key was kept';
  EXCEPTION WHEN check_violation THEN RAISE NOTICE 'PASS T6b a malformed person key is refused';
  END;
END $$;

-- T7 the browser's keys can neither read the table nor call the function; RLS is on.
SELECT pg_temp.ok(NOT has_table_privilege('anon', 'public.mail_thread_holders', 'SELECT')
              AND NOT has_table_privilege('authenticated', 'public.mail_thread_holders', 'SELECT')
              AND NOT has_table_privilege('authenticated', 'public.mail_thread_holders', 'INSERT'),
                  'T7 no client grant on the table');
SELECT pg_temp.ok(NOT has_function_privilege('anon', 'public.mail_thread_take(uuid, text, text, uuid, boolean, uuid)', 'EXECUTE')
              AND NOT has_function_privilege('authenticated', 'public.mail_thread_take(uuid, text, text, uuid, boolean, uuid)', 'EXECUTE')
              AND has_function_privilege('service_role', 'public.mail_thread_take(uuid, text, text, uuid, boolean, uuid)', 'EXECUTE'),
                  'T7b only service_role may take');
SELECT pg_temp.ok((SELECT relrowsecurity FROM pg_class WHERE oid = 'public.mail_thread_holders'::regclass),
                  'T7c row level security is on');

rollback;
