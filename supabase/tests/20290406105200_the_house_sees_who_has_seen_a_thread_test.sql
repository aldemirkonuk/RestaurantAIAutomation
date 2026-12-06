-- Who in the house has seen a thread (migration the_house_sees_who_has_seen_a_thread;
-- r112 mail-gap g2).
--
-- Run against a database built from supabase/migrations:
--   psql -v ON_ERROR_STOP=1 -f <this file>
-- One transaction, ROLLED BACK at the end. Each check raises 'FAIL <id>' or
-- notices 'PASS <id>'. Foreign keys to parent tables are dropped inside the
-- transaction so the rows need no house or person.
--
-- Fidelity: superuser, no RLS, synthetic rows only; production was not read.

\set ON_ERROR_STOP 1
begin;

ALTER TABLE public.mail_thread_seen DROP CONSTRAINT IF EXISTS mail_thread_seen_restaurant_id_fkey;
ALTER TABLE public.mail_thread_seen DROP CONSTRAINT IF EXISTS mail_thread_seen_user_id_fkey;

CREATE OR REPLACE FUNCTION pg_temp.ok(cond boolean, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF cond IS NOT TRUE THEN RAISE EXCEPTION 'FAIL %', label; END IF; RAISE NOTICE 'PASS %', label; END $$;

-- House H (1111..), house O (2222..). Two readers of H's guest thread g:one,
-- one of H's vendor thread v:one, one of O's thread with the same key.
INSERT INTO public.mail_thread_seen (user_id, restaurant_id, person_key, provider_id, thread_key, seen_through) VALUES
  ('eeeeeeee-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'guest:ayse@example.com', NULL, 'g:one', '2027-01-05 12:00+00'),
  ('eeeeeeee-0000-4000-8000-000000000002', '11111111-1111-4111-8111-111111111111', 'guest:ayse@example.com', NULL, 'g:one', '2027-01-05 10:00+00'),
  ('eeeeeeee-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'vendor:c0000000-0000-4000-8000-000000000001',
   'c0000000-0000-4000-8000-000000000001', 'v:one', '2027-01-05 09:00+00'),
  ('eeeeeeee-0000-4000-8000-000000000003', '22222222-2222-4222-8222-222222222222', 'guest:ayse@example.com', NULL, 'g:one', '2027-01-06 09:00+00');

-- S1: every mark on that thread of that person in that house, newest first; the key read case-blind.
DO $$ BEGIN
  PERFORM pg_temp.ok(
    (SELECT array_agg(user_id::text ORDER BY seen_through DESC)
       FROM public.mail_thread_seen_by('11111111-1111-4111-8111-111111111111', ' Guest:Ayse@Example.com', 'g:one'))
    = ARRAY['eeeeeeee-0000-4000-8000-000000000001', 'eeeeeeee-0000-4000-8000-000000000002'],
    'S1 both of this house''s readers, newest first');
END $$;

-- S2: another house's mark on the same key is never returned.
DO $$ BEGIN
  PERFORM pg_temp.ok(
    NOT EXISTS (SELECT 1 FROM public.mail_thread_seen_by('11111111-1111-4111-8111-111111111111', 'guest:ayse@example.com', 'g:one')
                 WHERE user_id = 'eeeeeeee-0000-4000-8000-000000000003'),
    'S2 another house''s mark is not this house''s');
END $$;

-- S3: another person's thread with the house is not this one.
DO $$ BEGIN
  PERFORM pg_temp.ok(
    (SELECT count(*) FROM public.mail_thread_seen_by('11111111-1111-4111-8111-111111111111', 'guest:ayse@example.com', 'v:one')) = 0
    AND (SELECT count(*) FROM public.mail_thread_seen_by('11111111-1111-4111-8111-111111111111',
           'vendor:c0000000-0000-4000-8000-000000000001', 'v:one')) = 1,
    'S3 the person key and the thread key both narrow');
END $$;

-- S4: service_role only.
DO $$ BEGIN
  PERFORM pg_temp.ok(
    has_function_privilege('service_role', 'public.mail_thread_seen_by(uuid, text, text)', 'EXECUTE')
    AND NOT has_function_privilege('anon', 'public.mail_thread_seen_by(uuid, text, text)', 'EXECUTE')
    AND NOT has_function_privilege('authenticated', 'public.mail_thread_seen_by(uuid, text, text)', 'EXECUTE'),
    'S4 callable by the service role alone');
END $$;

-- S5: seen_at is when the person was last shown the thread (updated_at), not the
-- letter's time they were shown through (B5 post-sync walk: "Seen by X 5 Dec").
UPDATE public.mail_thread_seen SET updated_at = '2027-01-07 08:30+00'
 WHERE user_id = 'eeeeeeee-0000-4000-8000-000000000001' AND thread_key = 'g:one'
   AND restaurant_id = '11111111-1111-4111-8111-111111111111';
DO $$ BEGIN
  PERFORM pg_temp.ok(
    (SELECT seen_at = '2027-01-07 08:30+00' AND seen_through = '2027-01-05 12:00+00'
       FROM public.mail_thread_seen_by('11111111-1111-4111-8111-111111111111', 'guest:ayse@example.com', 'g:one')
      WHERE user_id = 'eeeeeeee-0000-4000-8000-000000000001'),
    'S5 seen_at is the last showing, seen_through the letter');
END $$;

rollback;
