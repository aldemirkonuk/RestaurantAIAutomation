-- What each person has seen is kept for every kind of person (migration
-- what_each_person_has_seen_is_kept_for_every_kind; r111 mail-gap g4).
--
-- Run against a database built from supabase/migrations:
--   psql -v ON_ERROR_STOP=1 -f <this file>
-- One transaction, ROLLED BACK at the end. Each check raises 'FAIL <id>' or
-- notices 'PASS <id>'. Foreign keys to parent tables are dropped inside the
-- transaction so the rows need no house or vendor.
--
-- Fidelity: superuser, no RLS, synthetic rows only; production was not read.

\set ON_ERROR_STOP 1
begin;

ALTER TABLE public.procurement_conversations DROP CONSTRAINT IF EXISTS procurement_conversations_order_id_fkey,
  DROP CONSTRAINT IF EXISTS procurement_conversations_provider_id_fkey,
  DROP CONSTRAINT IF EXISTS procurement_conversations_restaurant_id_fkey,
  DROP CONSTRAINT IF EXISTS procurement_conversations_send_requested_by_fkey;
ALTER TABLE public.mail_thread_seen DROP CONSTRAINT IF EXISTS mail_thread_seen_restaurant_id_fkey;

CREATE OR REPLACE FUNCTION pg_temp.ok(cond boolean, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF cond IS NOT TRUE THEN RAISE EXCEPTION 'FAIL %', label; END IF; RAISE NOTICE 'PASS %', label; END $$;

-- House H. Vendor V1 thread v:one; guest ayse@example.com thread g:one; team
-- chef@house.test thread m:one.
--   v1  V1    v:one inbound  09:00
--   g1  guest g:one inbound  10:00
--   g2  guest g:one outbound 11:00 SENT
--   g3  guest g:one inbound  12:00.654321   (the guest thread's newest letter)
--   g4  guest g:one outbound 13:00 HOUSE_DRAFT (not a letter)
--   m1  team  m:one inbound  08:00
INSERT INTO public.procurement_conversations
  (id, restaurant_id, provider_id, kind, from_address, direction, channel, message_text, status, thread_key, received_at, sent_at, created_at, email_headers) VALUES
  ('a0000000-0000-4000-8000-0000000000a1', '11111111-1111-4111-8111-111111111111', 'c0000000-0000-4000-8000-000000000001', 'vendor', NULL,
   'inbound', 'email', 'Prices', 'DELIVERED', 'v:one', '2027-01-05 09:00+00', NULL, '2027-01-05 09:00+00', '{}'),
  ('a0000000-0000-4000-8000-0000000000b1', '11111111-1111-4111-8111-111111111111', NULL, 'guest', 'ayse@example.com',
   'inbound', 'email', 'A table for four?', 'DELIVERED', 'g:one', '2027-01-05 10:00+00', NULL, '2027-01-05 10:00+00', '{}'),
  ('a0000000-0000-4000-8000-0000000000b2', '11111111-1111-4111-8111-111111111111', NULL, 'guest', 'ayse@example.com',
   'outbound', 'email', 'Yes, at eight', 'SENT', 'g:one', NULL, '2027-01-05 11:00+00', '2027-01-05 11:00+00', '{}'),
  ('a0000000-0000-4000-8000-0000000000b3', '11111111-1111-4111-8111-111111111111', NULL, 'guest', 'ayse@example.com',
   'inbound', 'email', 'Thank you', 'DELIVERED', 'g:one', '2027-01-05 12:00:00.654321+00', NULL, '2027-01-05 12:00:00.654321+00', '{}'),
  ('a0000000-0000-4000-8000-0000000000b4', '11111111-1111-4111-8111-111111111111', NULL, 'guest', 'ayse@example.com',
   'outbound', 'email', 'Draft', 'HOUSE_DRAFT', 'g:one', NULL, NULL, '2027-01-05 13:00+00', '{}'),
  ('a0000000-0000-4000-8000-0000000000c1', '11111111-1111-4111-8111-111111111111', NULL, 'team', 'chef@house.test',
   'inbound', 'email', 'Short on lemons', 'DELIVERED', 'm:one', '2027-01-05 08:00+00', NULL, '2027-01-05 08:00+00', '{}');

-- G1: a guest's thread is marked under the guest's key, never past its newest
-- letter (the draft at 13:00 is not one), the key folded to lower case.
DO $$ DECLARE kept timestamptz; BEGIN
  kept := public.mail_thread_mark_seen('11111111-1111-4111-8111-111111111111', 'eeeeeeee-0000-4000-8000-000000000001',
            'guest:Ayse@Example.com', 'g:one', '2027-02-01 00:00+00');
  PERFORM pg_temp.ok(kept = '2027-01-05 12:00:00.654321+00'::timestamptz, 'G1a kept at the guest thread''s newest letter');
  PERFORM pg_temp.ok((SELECT person_key FROM public.mail_thread_seen WHERE thread_key = 'g:one') = 'guest:ayse@example.com',
                     'G1b kept under the lower-cased guest key');
  PERFORM pg_temp.ok((SELECT provider_id FROM public.mail_thread_seen WHERE thread_key = 'g:one') IS NULL,
                     'G1c a guest row names no vendor');
END $$;

-- G2: a team member's thread, a vendor's thread, and one read for all three
-- kinds in a single call (the read that once failed on a null vendor).
DO $$ DECLARE n int; t timestamptz; BEGIN
  PERFORM public.mail_thread_mark_seen('11111111-1111-4111-8111-111111111111', 'eeeeeeee-0000-4000-8000-000000000001',
            'team:chef@house.test', 'm:one', '2027-01-05 08:00+00');
  PERFORM public.mail_thread_mark_seen('11111111-1111-4111-8111-111111111111', 'eeeeeeee-0000-4000-8000-000000000001',
            'vendor:c0000000-0000-4000-8000-000000000001', 'v:one', '2027-01-05 09:00+00');
  SELECT count(*) INTO n FROM public.mail_seen_through_by_person('11111111-1111-4111-8111-111111111111',
           'eeeeeeee-0000-4000-8000-000000000001',
           ARRAY['vendor:c0000000-0000-4000-8000-000000000001', 'guest:ayse@example.com', 'team:chef@house.test',
                 'guest:nobody@example.com']);
  PERFORM pg_temp.ok(n = 3, 'G2a one row per kind with a mark; none for a person never opened');
  SELECT s.seen_through INTO t FROM public.mail_seen_through_by_person('11111111-1111-4111-8111-111111111111',
           'eeeeeeee-0000-4000-8000-000000000001', ARRAY['vendor:c0000000-0000-4000-8000-000000000001']) s;
  PERFORM pg_temp.ok(t = '2027-01-05 09:00+00'::timestamptz, 'G2b the vendor''s mark reads back');
  PERFORM pg_temp.ok((SELECT provider_id FROM public.mail_thread_seen WHERE thread_key = 'v:one')
                     = 'c0000000-0000-4000-8000-000000000001', 'G2c a vendor row still names its vendor');
END $$;

-- G3: keys that name no one, another person's thread, another house: nothing kept.
DO $$ BEGIN
  PERFORM pg_temp.ok(public.mail_thread_mark_seen('11111111-1111-4111-8111-111111111111', 'eeeeeeee-0000-4000-8000-000000000002',
            'guest:ayse@example.com', 'm:one', now()) IS NULL, 'G3a the team thread is not the guest''s');
  PERFORM pg_temp.ok(public.mail_thread_mark_seen('99999999-9999-4999-8999-999999999999', 'eeeeeeee-0000-4000-8000-000000000002',
            'guest:ayse@example.com', 'g:one', now()) IS NULL, 'G3b another house');
  PERFORM pg_temp.ok(public.mail_thread_mark_seen('11111111-1111-4111-8111-111111111111', 'eeeeeeee-0000-4000-8000-000000000002',
            'c0000000-0000-4000-8000-000000000001', 'v:one', now()) IS NULL, 'G3c a bare uuid is not a person key');
  PERFORM pg_temp.ok(public.mail_thread_mark_seen('11111111-1111-4111-8111-111111111111', 'eeeeeeee-0000-4000-8000-000000000002',
            'stranger:ayse@example.com', 'g:one', now()) IS NULL, 'G3d an unknown kind');
  PERFORM pg_temp.ok(NOT EXISTS (SELECT 1 FROM public.mail_thread_seen WHERE user_id = 'eeeeeeee-0000-4000-8000-000000000002'),
                     'G3e no row written');
END $$;

-- G4: the table refuses a row whose key and vendor disagree.
DO $$ BEGIN
  BEGIN
    INSERT INTO public.mail_thread_seen (user_id, restaurant_id, person_key, provider_id, thread_key, seen_through)
    VALUES ('eeeeeeee-0000-4000-8000-000000000003', '11111111-1111-4111-8111-111111111111',
            'guest:ayse@example.com', 'c0000000-0000-4000-8000-000000000001', 'g:one', now());
    RAISE EXCEPTION 'FAIL G4a a guest row naming a vendor was kept';
  EXCEPTION WHEN check_violation THEN RAISE NOTICE 'PASS G4a a guest row naming a vendor is refused';
  END;
  BEGIN
    INSERT INTO public.mail_thread_seen (user_id, restaurant_id, person_key, provider_id, thread_key, seen_through)
    VALUES ('eeeeeeee-0000-4000-8000-000000000003', '11111111-1111-4111-8111-111111111111',
            'vendor:c0000000-0000-4000-8000-000000000001', NULL, 'v:one', now());
    RAISE EXCEPTION 'FAIL G4b a vendor row with no vendor was kept';
  EXCEPTION WHEN check_violation THEN RAISE NOTICE 'PASS G4b a vendor row with no vendor is refused';
  END;
END $$;

-- G5: browsers reach neither function in its new shape.
DO $$ BEGIN
  PERFORM pg_temp.ok(NOT has_function_privilege('authenticated',
    'public.mail_thread_mark_seen(uuid, uuid, text, text, timestamp with time zone)', 'EXECUTE'), 'G5a no mark for authenticated');
  PERFORM pg_temp.ok(NOT has_function_privilege('anon',
    'public.mail_seen_through_by_person(uuid, uuid, text[])', 'EXECUTE'), 'G5b no read for anon');
  PERFORM pg_temp.ok(has_function_privilege('service_role',
    'public.mail_seen_through_by_person(uuid, uuid, text[])', 'EXECUTE'), 'G5c the gateway reads');
  PERFORM pg_temp.ok(to_regprocedure('public.mail_seen_through_by_person(uuid, uuid, uuid[])') IS NULL,
                     'G5d the vendor-only read is gone');
END $$;

rollback;
