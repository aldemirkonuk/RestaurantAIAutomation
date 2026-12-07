-- A Mail person page says who they are (migration a_mail_person_page_says_who_they_are; r113 mail-gap g1).
-- Run: pgtest.sh lane <worktree> <label>. One transaction, rolled back; synthetic rows only.
begin;
ALTER TABLE public.procurement_conversations DROP CONSTRAINT IF EXISTS procurement_conversations_order_id_fkey,
  DROP CONSTRAINT IF EXISTS procurement_conversations_provider_id_fkey,
  DROP CONSTRAINT IF EXISTS procurement_conversations_restaurant_id_fkey,
  DROP CONSTRAINT IF EXISTS procurement_conversations_send_requested_by_fkey;
ALTER TABLE public.restaurant_inbound_addresses DROP CONSTRAINT IF EXISTS restaurant_inbound_addresses_restaurant_id_fkey;
ALTER TABLE public.integration_oauth_connections DROP CONSTRAINT IF EXISTS integration_oauth_connections_restaurant_id_fkey,
  DROP CONSTRAINT IF EXISTS integration_oauth_connections_user_id_fkey;
CREATE OR REPLACE FUNCTION pg_temp.ok(cond boolean, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF cond IS NOT TRUE THEN RAISE EXCEPTION 'FAIL %', label; END IF; RAISE NOTICE 'PASS %', label; END $$;

-- House H (1111) has a door address and a vendor V. V wrote 1,200 letters from
-- sales@ (more than one PostgREST page), 3 from Billing@ (mixed case), one
-- copy of a letter (same Message-ID twice), one out-of-office, 2 with no
-- sender address, and one reply from the house (outbound). Their letters went
-- to the house door, Cc'd a colleague outside the house. House H2 (2222) has
-- V too, from another address, to its own door.
INSERT INTO public.restaurant_inbound_addresses (restaurant_id, address, token, is_active) VALUES
  ('11111111-1111-4111-8111-111111111111', 'h-door@in.example', 'tok-h', false),
  ('22222222-2222-4222-8222-222222222222', 'h2-door@in.example', 'tok-h2', true);

-- H2 connected a mailbox whose address V Cc's on its letters to H: H2's mailbox is not H's address.
INSERT INTO public.integration_oauth_connections (user_id, provider, integration_id, restaurant_id, account_email) VALUES
  ('f0000000-0000-4000-8000-0000000000f1', 'google', 'gmail', '22222222-2222-4222-8222-222222222222', 'Colleague@v.example');

INSERT INTO public.procurement_conversations
  (id, restaurant_id, provider_id, kind, from_address, to_addresses, direction, channel, message_text, status, thread_key, received_at, created_at, email_headers, message_id)
SELECT gen_random_uuid(), '11111111-1111-4111-8111-111111111111', 'c0000000-0000-4000-8000-000000000001', 'vendor',
       'sales@v.example', ARRAY['h-door@in.example', 'colleague@v.example'], 'inbound', 'email', 'Prices', 'RECEIVED', 'gm:v' || (n % 7),
       '2027-01-01 00:00+00'::timestamptz + make_interval(mins => n), '2027-01-01 00:00+00'::timestamptz + make_interval(mins => n), '{}', NULL
FROM generate_series(1, 1200) n;

INSERT INTO public.procurement_conversations
  (id, restaurant_id, provider_id, kind, from_address, to_addresses, direction, channel, message_text, status, thread_key, received_at, created_at, email_headers, message_id, sent_at) VALUES
  ('a0000000-0000-4000-8000-0000000000b1', '11111111-1111-4111-8111-111111111111', 'c0000000-0000-4000-8000-000000000001', 'vendor', 'Billing@V.example', ARRAY['H-Door@in.example'], 'inbound', 'email', 'Invoice 1', 'RECEIVED', 'gm:b', '2027-02-01 09:00+00', '2027-02-01 09:00+00', '{}', '<m1@v>', NULL),
  ('a0000000-0000-4000-8000-0000000000b2', '11111111-1111-4111-8111-111111111111', 'c0000000-0000-4000-8000-000000000001', 'vendor', 'billing@v.example', ARRAY['h-door@in.example'], 'inbound', 'email', 'Invoice 1 again', 'RECEIVED', 'gm:b', '2027-02-01 09:01+00', '2027-02-01 09:01+00', '{}', '<m1@v>', NULL),
  ('a0000000-0000-4000-8000-0000000000b3', '11111111-1111-4111-8111-111111111111', 'c0000000-0000-4000-8000-000000000001', 'vendor', 'billing@v.example', ARRAY['h-door@in.example', 'h2-door@in.example'], 'inbound', 'email', 'Invoice 2', 'RECEIVED', 'gm:b', '2027-02-02 09:00+00', '2027-02-02 09:00+00', '{}', '<m2@v>', NULL),
  ('a0000000-0000-4000-8000-0000000000b4', '11111111-1111-4111-8111-111111111111', 'c0000000-0000-4000-8000-000000000001', 'vendor', 'billing@v.example', ARRAY['h-door@in.example'], 'inbound', 'email', 'Invoice 3', 'RECEIVED', 'gm:b', '2027-02-03 09:00+00', '2027-02-03 09:00+00', '{}', '<m3@v>', NULL),
  ('a0000000-0000-4000-8000-0000000000b5', '11111111-1111-4111-8111-111111111111', 'c0000000-0000-4000-8000-000000000001', 'vendor', 'away@v.example', ARRAY['h-door@in.example'], 'inbound', 'email', 'Out of office', 'RECEIVED', 'gm:b', '2027-02-04 09:00+00', '2027-02-04 09:00+00', '{"transport":{"autoReplied":true}}', '<m4@v>', NULL),
  ('a0000000-0000-4000-8000-0000000000b6', '11111111-1111-4111-8111-111111111111', 'c0000000-0000-4000-8000-000000000001', 'vendor', NULL, '{}', 'inbound', 'email', 'Old letter', 'RECEIVED', 'gm:o', '2026-01-01 09:00+00', '2026-01-01 09:00+00', '{}', NULL, NULL),
  ('a0000000-0000-4000-8000-0000000000b7', '11111111-1111-4111-8111-111111111111', 'c0000000-0000-4000-8000-000000000001', 'vendor', '', '{}', 'inbound', 'email', 'Old letter 2', 'RECEIVED', 'gm:o', '2026-01-02 09:00+00', '2026-01-02 09:00+00', '{}', NULL, NULL),
  ('a0000000-0000-4000-8000-0000000000b8', '11111111-1111-4111-8111-111111111111', 'c0000000-0000-4000-8000-000000000001', 'vendor', 'h-door@in.example', ARRAY['sales@v.example'], 'outbound', 'email', 'Thanks', 'SENT', 'gm:b', NULL, '2027-02-05 09:00+00', '{}', '<m5@h>', '2027-02-05 09:00+00'),
  ('d0000000-0000-4000-8000-0000000000d1', '22222222-2222-4222-8222-222222222222', 'c0000000-0000-4000-8000-000000000001', 'vendor', 'other@v.example', ARRAY['h2-door@in.example'], 'inbound', 'email', 'Other house', 'RECEIVED', 'gm:x', '2027-03-01 09:00+00', '2027-03-01 09:00+00', '{}', NULL, NULL),
  -- A guest of H wrote twice to H's door and once Cc'd only outsiders.
  ('e0000000-0000-4000-8000-0000000000e1', '11111111-1111-4111-8111-111111111111', NULL, 'guest', 'jane@x.example', ARRAY['h-door@in.example'], 'inbound', 'email', 'Table for 4', 'DELIVERED', 'gm:g', '2027-01-05 10:00+00', '2027-01-05 10:00+00', '{}', NULL, NULL),
  ('e0000000-0000-4000-8000-0000000000e2', '11111111-1111-4111-8111-111111111111', NULL, 'guest', 'jane@x.example', ARRAY['h-door@in.example', 'friend@x.example'], 'inbound', 'email', 'Make it 5', 'DELIVERED', 'gm:g', '2027-01-06 10:00+00', '2027-01-06 10:00+00', '{}', NULL, NULL);

CREATE TEMP TABLE r AS SELECT * FROM public.mail_person_addresses('11111111-1111-4111-8111-111111111111', 'c0000000-0000-4000-8000-000000000001', NULL, NULL, false);

SELECT pg_temp.ok((SELECT letters FROM r WHERE side = 'from' AND address = 'sales@v.example') = 1200, 'over-1000-letters-counted-whole');
SELECT pg_temp.ok((SELECT letters FROM r WHERE side = 'from' AND address = 'billing@v.example') = 3, 'lower-cased-and-a-copy-counted-once');
SELECT pg_temp.ok((SELECT last_at FROM r WHERE side = 'from' AND address = 'billing@v.example') = '2027-02-03 09:00+00', 'newest-letter-time');
SELECT pg_temp.ok(NOT EXISTS (SELECT 1 FROM r WHERE address = 'away@v.example'), 'automatic-mail-is-not-the-person');
SELECT pg_temp.ok((SELECT letters FROM r WHERE side = 'none') = 2, 'letters-with-no-address-said');
SELECT pg_temp.ok(NOT EXISTS (SELECT 1 FROM r WHERE address = 'h-door@in.example' AND side = 'from'), 'the-house-reply-is-not-their-address');
SELECT pg_temp.ok((SELECT letters FROM r WHERE side = 'to' AND address = 'h-door@in.example') = 1203, 'house-address-they-wrote-to');
SELECT pg_temp.ok(NOT EXISTS (SELECT 1 FROM r WHERE side = 'to' AND address = 'colleague@v.example'), 'a-cc-outside-the-house-is-never-listed');
SELECT pg_temp.ok(NOT EXISTS (SELECT 1 FROM r WHERE address IN ('other@v.example', 'h2-door@in.example')), 'another-house-letters-never');
-- Invoice 2 was also Cc'd to H2's door: another house's address is not this house's.
SELECT pg_temp.ok((SELECT count(*) FROM r WHERE side = 'from') <= 10 AND (SELECT count(*) FROM r) = 4, 'shape');

-- A staff caller: the vendor's addresses, never the house's own.
SELECT pg_temp.ok((SELECT count(*) FROM public.mail_person_addresses('11111111-1111-4111-8111-111111111111', 'c0000000-0000-4000-8000-000000000001', NULL, NULL, true) WHERE side = 'to') = 0
                  AND (SELECT count(*) FROM public.mail_person_addresses('11111111-1111-4111-8111-111111111111', 'c0000000-0000-4000-8000-000000000001', NULL, NULL, true) WHERE side = 'from') = 2, 'staff-no-house-addresses');
-- The other house reads its own letters of the same vendor only.
SELECT pg_temp.ok((SELECT string_agg(side || ':' || address || ':' || letters, ',' ORDER BY side) FROM public.mail_person_addresses('22222222-2222-4222-8222-222222222222', 'c0000000-0000-4000-8000-000000000001', NULL, NULL, false))
                  = 'from:other@v.example:1,to:h2-door@in.example:1', 'other-house-its-own');
-- A guest: owner reads; staff reads nothing; the wrong kind reads nothing.
SELECT pg_temp.ok((SELECT string_agg(side || ':' || address || ':' || letters, ',' ORDER BY side) FROM public.mail_person_addresses('11111111-1111-4111-8111-111111111111', NULL, 'guest', 'Jane@x.example', false))
                  = 'from:jane@x.example:2,to:h-door@in.example:2', 'guest-owner');
SELECT pg_temp.ok((SELECT count(*) FROM public.mail_person_addresses('11111111-1111-4111-8111-111111111111', NULL, 'guest', 'jane@x.example', true)) = 0, 'guest-staff-nothing');
SELECT pg_temp.ok((SELECT count(*) FROM public.mail_person_addresses('11111111-1111-4111-8111-111111111111', NULL, 'team', 'jane@x.example', false)) = 0, 'guest-as-team-nothing');
SELECT pg_temp.ok((SELECT count(*) FROM public.mail_person_addresses('22222222-2222-4222-8222-222222222222', NULL, 'guest', 'jane@x.example', false)) = 0, 'guest-other-house-nothing');
SELECT pg_temp.ok((SELECT count(*) FROM public.mail_person_addresses('11111111-1111-4111-8111-111111111111', NULL, NULL, NULL, false)) = 0, 'no-person-nothing');
-- Only the gateway may call it.
SELECT pg_temp.ok(NOT has_function_privilege('authenticated', 'public.mail_person_addresses(uuid, uuid, text, text, boolean)', 'EXECUTE')
                  AND NOT has_function_privilege('anon', 'public.mail_person_addresses(uuid, uuid, text, text, boolean)', 'EXECUTE')
                  AND has_function_privilege('service_role', 'public.mail_person_addresses(uuid, uuid, text, text, boolean)', 'EXECUTE'), 'service-role-only');
rollback;
