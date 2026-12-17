-- "Mine" on the Mail list, 1 of 2: list_mail_vendors (migration
-- a_mail_vendor_list_shows_the_threads_i_have; r112 mail-fix, mail-gap g2 web).
-- Run: psql -v ON_ERROR_STOP=1 -f <this file>, against a database built from
-- supabase/migrations. One transaction, rolled back; synthetic rows only.
-- Each check raises 'FAIL <id>' or notices 'PASS <id>'.
begin;
ALTER TABLE public.procurement_conversations DROP CONSTRAINT IF EXISTS procurement_conversations_order_id_fkey,
  DROP CONSTRAINT IF EXISTS procurement_conversations_provider_id_fkey,
  DROP CONSTRAINT IF EXISTS procurement_conversations_restaurant_id_fkey,
  DROP CONSTRAINT IF EXISTS procurement_conversations_send_requested_by_fkey;
ALTER TABLE public.mail_thread_holders DROP CONSTRAINT IF EXISTS mail_thread_holders_restaurant_id_fkey;
CREATE OR REPLACE FUNCTION pg_temp.ok(cond boolean, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF cond IS NOT TRUE THEN RAISE EXCEPTION 'FAIL %', label; END IF; RAISE NOTICE 'PASS %', label; END $$;

-- House H: vendor V1 (09:00), vendor V3 (09:30), guest g1 (10:00), guest g2 (10:30), vendor V2 (11:00, the newest).
-- House H2: its own letters from V2 and from g2.
-- Ayşe (A) has V1's and V3's threads in H. Deniz (D) has g1's thread in H.
-- Ayşe ALSO has V2's thread in H2, and Deniz has g2's thread in H2: those rows
-- must never list V2 or g2 in H (one cross-house case per page CTE).
INSERT INTO public.procurement_conversations
  (id, restaurant_id, provider_id, kind, from_address, direction, channel, message_text, status, thread_key, received_at, created_at, email_headers) VALUES
  ('a0000000-0000-4000-8000-0000000000a1', '11111111-1111-4111-8111-111111111111', 'c0000000-0000-4000-8000-000000000001', 'vendor', 'v1@v.example', 'inbound', 'email', 'Prices', 'RECEIVED', 'gm:v1', '2027-01-05 09:00+00', '2027-01-05 09:00+00', '{}'),
  ('a0000000-0000-4000-8000-0000000000a3', '11111111-1111-4111-8111-111111111111', 'c0000000-0000-4000-8000-000000000003', 'vendor', 'v3@v.example', 'inbound', 'email', 'Lemons', 'RECEIVED', 'gm:v3', '2027-01-05 09:30+00', '2027-01-05 09:30+00', '{}'),
  ('a0000000-0000-4000-8000-0000000000b1', '11111111-1111-4111-8111-111111111111', NULL, 'guest', 'g1@x.example', 'inbound', 'email', 'A table', 'DELIVERED', 'gm:g1', '2027-01-05 10:00+00', '2027-01-05 10:00+00', '{}'),
  ('a0000000-0000-4000-8000-0000000000b2', '11111111-1111-4111-8111-111111111111', NULL, 'guest', 'g2@x.example', 'inbound', 'email', 'Two of us', 'DELIVERED', 'gm:g2', '2027-01-05 10:30+00', '2027-01-05 10:30+00', '{}'),
  ('d0000000-0000-4000-8000-0000000000b2', '22222222-2222-4222-8222-222222222222', NULL, 'guest', 'g2@x.example', 'inbound', 'email', 'Two of us there', 'DELIVERED', 'gm:g2b', '2027-01-05 12:30+00', '2027-01-05 12:30+00', '{}'),
  ('a0000000-0000-4000-8000-0000000000a2', '11111111-1111-4111-8111-111111111111', 'c0000000-0000-4000-8000-000000000002', 'vendor', 'v2@v.example', 'inbound', 'email', 'Fish', 'RECEIVED', 'gm:v2', '2027-01-05 11:00+00', '2027-01-05 11:00+00', '{}'),
  ('d0000000-0000-4000-8000-0000000000a2', '22222222-2222-4222-8222-222222222222', 'c0000000-0000-4000-8000-000000000002', 'vendor', 'v2@v.example', 'inbound', 'email', 'Fish too', 'RECEIVED', 'gm:v2b', '2027-01-05 12:00+00', '2027-01-05 12:00+00', '{}');

INSERT INTO public.mail_thread_holders (restaurant_id, person_key, thread_key, held_by) VALUES
  ('11111111-1111-4111-8111-111111111111', 'vendor:c0000000-0000-4000-8000-000000000001', 'gm:v1', 'aaaaaaaa-0000-4000-8000-000000000001'),
  ('11111111-1111-4111-8111-111111111111', 'vendor:c0000000-0000-4000-8000-000000000003', 'gm:v3', 'aaaaaaaa-0000-4000-8000-000000000001'),
  ('11111111-1111-4111-8111-111111111111', 'guest:g1@x.example', 'gm:g1', 'aaaaaaaa-0000-4000-8000-000000000002'),
  -- the other house: Ayşe has V2 there, under the same person key
  ('22222222-2222-4222-8222-222222222222', 'vendor:c0000000-0000-4000-8000-000000000002', 'gm:v2b', 'aaaaaaaa-0000-4000-8000-000000000001'),
  ('22222222-2222-4222-8222-222222222222', 'guest:g2@x.example', 'gm:g2b', 'aaaaaaaa-0000-4000-8000-000000000002');

-- V0 no p_held_by: every vendor, as before (V2 newest, then V3, V1).
SELECT pg_temp.ok((SELECT string_agg(key, ',' ORDER BY last_at DESC)
                   FROM public.list_mail_vendors('11111111-1111-4111-8111-111111111111', false)) =
                  'vendor:c0000000-0000-4000-8000-000000000002,vendor:c0000000-0000-4000-8000-000000000003,vendor:c0000000-0000-4000-8000-000000000001',
                  'V0 no p_held_by lists every vendor');

-- V1 Ayşe's: V3 and V1; never V2, whom she has only in house H2 (the cross-house case).
SELECT pg_temp.ok((SELECT string_agg(key, ',' ORDER BY last_at DESC)
                   FROM public.list_mail_vendors('11111111-1111-4111-8111-111111111111', false,
                          p_held_by => 'aaaaaaaa-0000-4000-8000-000000000001')) =
                  'vendor:c0000000-0000-4000-8000-000000000003,vendor:c0000000-0000-4000-8000-000000000001',
                  'V1 Ayşe''s vendors, never another house''s hold');
SELECT pg_temp.ok((SELECT string_agg(key, ',') FROM public.list_mail_vendors('22222222-2222-4222-8222-222222222222', false,
                          p_held_by => 'aaaaaaaa-0000-4000-8000-000000000001')) =
                  'vendor:c0000000-0000-4000-8000-000000000002',
                  'V1b in house H2 the same person lists V2 only');

-- V2 inside the page, before LIMIT: a page of one is her newest (V3), and the next is V1.
SELECT pg_temp.ok((SELECT string_agg(key, ',') FROM public.list_mail_vendors('11111111-1111-4111-8111-111111111111', false,
                          p_limit => 1, p_held_by => 'aaaaaaaa-0000-4000-8000-000000000001')) =
                  'vendor:c0000000-0000-4000-8000-000000000003',
                  'V2 a page of one is a full page of hers');
SELECT pg_temp.ok((SELECT string_agg(key, ',') FROM public.list_mail_vendors('11111111-1111-4111-8111-111111111111', false,
                          p_after_at => '2027-01-05 09:30+00', p_after_key => 'vendor:c0000000-0000-4000-8000-000000000003',
                          p_limit => 1, p_held_by => 'aaaaaaaa-0000-4000-8000-000000000001')) =
                  'vendor:c0000000-0000-4000-8000-000000000001',
                  'V2b the next page of hers is the next of hers');

-- V3 Deniz has no vendor's thread in H: none.
SELECT pg_temp.ok((SELECT count(*) FROM public.list_mail_vendors('11111111-1111-4111-8111-111111111111', false,
                          p_held_by => 'aaaaaaaa-0000-4000-8000-000000000002')) = 0,
                  'V3 a person with no vendor thread lists no vendor');

-- V4 one signature, service_role only; list_mail_people (8-argument call) still answers.
SELECT pg_temp.ok((SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                   WHERE n.nspname = 'public' AND p.proname = 'list_mail_vendors') = 1,
                  'V4 one list_mail_vendors');
SELECT pg_temp.ok(NOT has_function_privilege('anon',
                    'public.list_mail_vendors(uuid, boolean, boolean, timestamp with time zone, text, integer, text, boolean, uuid, text)', 'EXECUTE')
                  AND NOT has_function_privilege('authenticated',
                    'public.list_mail_vendors(uuid, boolean, boolean, timestamp with time zone, text, integer, text, boolean, uuid, text)', 'EXECUTE')
                  AND has_function_privilege('service_role',
                    'public.list_mail_vendors(uuid, boolean, boolean, timestamp with time zone, text, integer, text, boolean, uuid, text)', 'EXECUTE'),
                  'V4b service_role only');
SELECT pg_temp.ok((SELECT count(*) FROM public.list_mail_people('11111111-1111-4111-8111-111111111111', false)) = 5,
                  'V4c list_mail_people still lists everyone through the new signature');
rollback;
