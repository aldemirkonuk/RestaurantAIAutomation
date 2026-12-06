-- What each person has seen is marked as new again (migration
-- a_reader_can_mark_a_thread_as_new_again; r111 mail-gap g5). Needs the g4 migration too.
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

-- U1: a guest's thread read through its newest letter reads as new again: the mark
-- goes to one MILLISECOND before the newest inbound letter (12:00:00.654321), and
-- the draft at 13:00 and our own reply at 11:00 are not it.
DO $$ DECLARE kept timestamptz; BEGIN
  PERFORM public.mail_thread_mark_seen('11111111-1111-4111-8111-111111111111', 'eeeeeeee-0000-4000-8000-000000000001',
            'guest:ayse@example.com', 'g:one', '2027-02-01 00:00+00');
  kept := public.mail_thread_mark_unseen('11111111-1111-4111-8111-111111111111', 'eeeeeeee-0000-4000-8000-000000000001',
            'Guest:Ayse@Example.com', 'g:one');
  PERFORM pg_temp.ok(kept = '2027-01-05 12:00:00.653321+00'::timestamptz, 'U1a the mark is one millisecond before the newest inbound letter');
  PERFORM pg_temp.ok(date_trunc('milliseconds', kept) < date_trunc('milliseconds', '2027-01-05 12:00:00.654321+00'::timestamptz),
                     'U1b a millisecond parser still sees the letter as later than the mark');
  PERFORM pg_temp.ok((SELECT seen_through FROM public.mail_thread_seen WHERE thread_key = 'g:one'
                       AND user_id = 'eeeeeeee-0000-4000-8000-000000000001') = kept, 'U1c the row now says so');
  PERFORM pg_temp.ok((SELECT count(*) FROM public.mail_thread_seen WHERE thread_key = 'g:one') = 1, 'U1d the same row, not a second one');
END $$;

-- U2: another reader's mark is not touched, and marking again keeps the same time.
DO $$ DECLARE other timestamptz; BEGIN
  PERFORM public.mail_thread_mark_seen('11111111-1111-4111-8111-111111111111', 'eeeeeeee-0000-4000-8000-000000000002',
            'guest:ayse@example.com', 'g:one', '2027-02-01 00:00+00');
  PERFORM public.mail_thread_mark_unseen('11111111-1111-4111-8111-111111111111', 'eeeeeeee-0000-4000-8000-000000000001',
            'guest:ayse@example.com', 'g:one');
  SELECT seen_through INTO other FROM public.mail_thread_seen
   WHERE thread_key = 'g:one' AND user_id = 'eeeeeeee-0000-4000-8000-000000000002';
  PERFORM pg_temp.ok(other = '2027-01-05 12:00:00.654321+00'::timestamptz, 'U2a the other reader still has it seen');
END $$;

-- U3: a vendor's thread, and a team member's.
DO $$ BEGIN
  PERFORM public.mail_thread_mark_seen('11111111-1111-4111-8111-111111111111', 'eeeeeeee-0000-4000-8000-000000000001',
            'vendor:c0000000-0000-4000-8000-000000000001', 'v:one', '2027-02-01 00:00+00');
  PERFORM pg_temp.ok(public.mail_thread_mark_unseen('11111111-1111-4111-8111-111111111111', 'eeeeeeee-0000-4000-8000-000000000001',
            'vendor:c0000000-0000-4000-8000-000000000001', 'v:one') = '2027-01-05 08:59:59.999+00'::timestamptz, 'U3a a vendor thread');
  PERFORM pg_temp.ok(public.mail_thread_mark_unseen('11111111-1111-4111-8111-111111111111', 'eeeeeeee-0000-4000-8000-000000000001',
            'team:chef@house.test', 'm:one') = '2027-01-05 07:59:59.999+00'::timestamptz, 'U3b a team thread, never opened before');
END $$;

-- U4: nothing to come back to, or not this house's, or no one: NULL and nothing written.
DO $$ BEGIN
  PERFORM pg_temp.ok(public.mail_thread_mark_unseen('99999999-9999-4999-8999-999999999999', 'eeeeeeee-0000-4000-8000-000000000003',
            'guest:ayse@example.com', 'g:one') IS NULL, 'U4a another house');
  PERFORM pg_temp.ok(public.mail_thread_mark_unseen('11111111-1111-4111-8111-111111111111', 'eeeeeeee-0000-4000-8000-000000000003',
            'guest:ayse@example.com', 'm:one') IS NULL, 'U4b a thread that is not the guest''s');
  PERFORM pg_temp.ok(public.mail_thread_mark_unseen('11111111-1111-4111-8111-111111111111', 'eeeeeeee-0000-4000-8000-000000000003',
            'stranger:ayse@example.com', 'g:one') IS NULL, 'U4c an unknown kind');
  PERFORM pg_temp.ok(public.mail_thread_mark_unseen('11111111-1111-4111-8111-111111111111', 'eeeeeeee-0000-4000-8000-000000000003',
            'c0000000-0000-4000-8000-000000000001', 'v:one') IS NULL, 'U4d a bare uuid is not a person key');
  PERFORM pg_temp.ok(NOT EXISTS (SELECT 1 FROM public.mail_thread_seen WHERE user_id = 'eeeeeeee-0000-4000-8000-000000000003'),
                     'U4e no row written');
END $$;

-- U5: a thread with only our own letters has no inbound letter to come back to.
DO $$ BEGIN
  INSERT INTO public.procurement_conversations
    (id, restaurant_id, provider_id, kind, from_address, direction, channel, message_text, status, thread_key, received_at, sent_at, created_at, email_headers)
  VALUES ('a0000000-0000-4000-8000-0000000000d1', '11111111-1111-4111-8111-111111111111', NULL, 'guest', 'ayse@example.com',
          'outbound', 'email', 'We wrote first', 'SENT', 'g:ours', NULL, '2027-01-06 09:00+00', '2027-01-06 09:00+00', '{}');
  PERFORM pg_temp.ok(public.mail_thread_mark_unseen('11111111-1111-4111-8111-111111111111', 'eeeeeeee-0000-4000-8000-000000000001',
            'guest:ayse@example.com', 'g:ours') IS NULL, 'U5a only our letters: nothing to mark');
  PERFORM pg_temp.ok(NOT EXISTS (SELECT 1 FROM public.mail_thread_seen WHERE thread_key = 'g:ours'), 'U5b no row written');
END $$;

-- U7: a second copy of a letter (same Message-ID) is not the newest letter.
DO $$ BEGIN
  INSERT INTO public.procurement_conversations
    (id, restaurant_id, provider_id, kind, from_address, direction, channel, message_text, status, thread_key, received_at, sent_at, created_at, email_headers, message_id)
  VALUES ('a0000000-0000-4000-8000-0000000000e1', '11111111-1111-4111-8111-111111111111', 'c0000000-0000-4000-8000-000000000001', 'vendor', NULL,
          'inbound', 'email', 'Prices', 'DELIVERED', 'v:copy', '2027-01-07 10:00+00', NULL, '2027-01-07 10:00+00', '{}', '<same@vendor.test>'),
         ('a0000000-0000-4000-8000-0000000000e2', '11111111-1111-4111-8111-111111111111', 'c0000000-0000-4000-8000-000000000001', 'vendor', NULL,
          'inbound', 'email', 'Prices', 'DELIVERED', 'v:copy', '2027-01-07 11:00+00', NULL, '2027-01-07 11:00+00', '{}', 'same@vendor.test');
  PERFORM pg_temp.ok(public.mail_thread_mark_unseen('11111111-1111-4111-8111-111111111111', 'eeeeeeee-0000-4000-8000-000000000001',
            'vendor:c0000000-0000-4000-8000-000000000001', 'v:copy') = '2027-01-07 09:59:59.999+00'::timestamptz, 'U7a the copy at 11:00 is not a letter');
END $$;

-- U6: browsers do not reach it; the gateway does.
DO $$ BEGIN
  PERFORM pg_temp.ok(NOT has_function_privilege('authenticated',
    'public.mail_thread_mark_unseen(uuid, uuid, text, text)', 'EXECUTE'), 'U6a no unmark for authenticated');
  PERFORM pg_temp.ok(NOT has_function_privilege('anon',
    'public.mail_thread_mark_unseen(uuid, uuid, text, text)', 'EXECUTE'), 'U6b no unmark for anon');
  PERFORM pg_temp.ok(has_function_privilege('service_role',
    'public.mail_thread_mark_unseen(uuid, uuid, text, text)', 'EXECUTE'), 'U6c the gateway may');
END $$;

rollback;
