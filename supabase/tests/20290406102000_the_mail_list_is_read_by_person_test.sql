-- A mail thread is one vendor's letters under one key, read in the letters'
-- own time (migration the_mail_list_is_read_by_person; QA round 18 on #895:
-- the page asked for by key alone merged two vendors, and read in created_at).
--
-- Run against a database built from supabase/migrations:
--   psql -v ON_ERROR_STOP=1 -f <this file>
-- Everything it writes is inside one transaction that is ROLLED BACK at the
-- end. Each check raises 'FAIL <id>' or notices 'PASS <id>'; the run stops at
-- the first failure. Foreign keys to the parent tables are dropped inside the
-- transaction so the rows need no house or vendor; the rollback restores them.
--
-- Fidelity: run as a superuser with no RLS; synthetic rows only, production
-- was not read.

\set ON_ERROR_STOP 1
begin;

ALTER TABLE public.procurement_conversations DROP CONSTRAINT IF EXISTS procurement_conversations_order_id_fkey,
  DROP CONSTRAINT IF EXISTS procurement_conversations_provider_id_fkey,
  DROP CONSTRAINT IF EXISTS procurement_conversations_restaurant_id_fkey,
  DROP CONSTRAINT IF EXISTS procurement_conversations_send_requested_by_fkey;

CREATE OR REPLACE FUNCTION pg_temp.ok(cond boolean, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF cond IS NOT TRUE THEN RAISE EXCEPTION 'FAIL %', label; END IF; RAISE NOTICE 'PASS %', label; END $$;

-- House H, vendors V1 and V2 sharing the key gm:shared; house H2 reuses it.
--   a1  V1 inbound   received 09:00, stored 12:00   (a backfill: stored late)
--   a2  V1 outbound  sent     10:00, stored 10:00
--   b1  V2 inbound   received 09:30, stored 09:30
--   b0  V2 house draft         08:00  (withheld from staff; would own the key)
--   z1  H2 V1 inbound received 08:30 under the same key
INSERT INTO public.procurement_conversations
  (id, restaurant_id, provider_id, direction, channel, message_text, status, thread_key, received_at, sent_at, created_at, email_headers) VALUES
  ('a0000000-0000-4000-8000-0000000000a1', '11111111-1111-4111-8111-111111111111', 'c0000000-0000-4000-8000-000000000001',
   'inbound', 'email', 'Prices attached', 'DELIVERED', 'gm:shared', '2027-01-05 09:00+00', NULL, '2027-01-05 12:00+00', '{"subject":"Spring list"}'),
  ('a0000000-0000-4000-8000-0000000000a2', '11111111-1111-4111-8111-111111111111', 'c0000000-0000-4000-8000-000000000001',
   'outbound', 'email', 'Thank you', 'SENT', 'gm:shared', NULL, '2027-01-05 10:00+00', '2027-01-05 10:00+00', '{}'),
  ('b0000000-0000-4000-8000-0000000000b1', '11111111-1111-4111-8111-111111111111', 'c0000000-0000-4000-8000-000000000002',
   'inbound', 'email', 'Other vendor', 'DELIVERED', 'gm:shared', '2027-01-05 09:30+00', NULL, '2027-01-05 09:30+00', '{"subject":"Not yours"}'),
  ('b0000000-0000-4000-8000-0000000000b0', '11111111-1111-4111-8111-111111111111', 'c0000000-0000-4000-8000-000000000002',
   'outbound', 'email', 'Unsent draft', 'HOUSE_DRAFT', 'gm:shared', NULL, NULL, '2027-01-05 08:00+00', '{}'),
  ('f0000000-0000-4000-8000-0000000000f1', '99999999-9999-4999-8999-999999999999', 'c0000000-0000-4000-8000-000000000001',
   'inbound', 'email', 'Another house', 'DELIVERED', 'gm:shared', '2027-01-05 08:30+00', NULL, '2027-01-05 08:30+00', '{}');

-- T1: by key alone, the page is one vendor's: the first visible letter's (V1).
DO $$ DECLARE ids uuid[]; vs uuid[]; BEGIN
  -- WITH ORDINALITY keeps the order the function returned, so T2 checks it.
  SELECT array_agg(t.id ORDER BY t.ordinality), array_agg(DISTINCT t.provider_id)
    INTO ids, vs
    FROM public.mail_thread_letters('11111111-1111-4111-8111-111111111111', 'gm:shared') WITH ORDINALITY AS t;
  PERFORM pg_temp.ok(vs = ARRAY['c0000000-0000-4000-8000-000000000001'::uuid], 'T1 key alone reads one vendor, never two');
  -- T2: read in the letters' own time: sent 10:00 before received 09:00,
  -- although the 09:00 letter was stored last (created_at 12:00).
  PERFORM pg_temp.ok(ids = ARRAY['a0000000-0000-4000-8000-0000000000a2'::uuid, 'a0000000-0000-4000-8000-0000000000a1'::uuid],
                     'T2 newest first by received/sent time, not created_at');
END $$;

-- T3: naming the vendor reads that vendor only.
DO $$ DECLARE ids uuid[]; BEGIN
  SELECT array_agg(id) INTO ids FROM public.mail_thread_letters(
    '11111111-1111-4111-8111-111111111111', 'gm:shared', 'c0000000-0000-4000-8000-000000000002', true);
  PERFORM pg_temp.ok(ids = ARRAY['b0000000-0000-4000-8000-0000000000b1'::uuid], 'T3 with=V2 reads V2 alone, its draft withheld');
END $$;

-- T4: an owner/manager sees V2's 08:00 draft, which then owns the bare key.
DO $$ DECLARE vs uuid[]; BEGIN
  SELECT array_agg(DISTINCT provider_id) INTO vs FROM public.mail_thread_letters(
    '11111111-1111-4111-8111-111111111111', 'gm:shared', NULL, false);
  PERFORM pg_temp.ok(vs = ARRAY['c0000000-0000-4000-8000-000000000002'::uuid], 'T4 a withheld letter never picks the owner for staff, only for owners');
END $$;

-- T5: the page cursor is (at, id): after a2 comes a1 alone.
DO $$ DECLARE ids uuid[]; BEGIN
  SELECT array_agg(id) INTO ids FROM public.mail_thread_letters(
    '11111111-1111-4111-8111-111111111111', 'gm:shared', 'c0000000-0000-4000-8000-000000000001', true,
    '2027-01-05 10:00+00', 'a0000000-0000-4000-8000-0000000000a2');
  PERFORM pg_temp.ok(ids = ARRAY['a0000000-0000-4000-8000-0000000000a1'::uuid], 'T5 keyset page on (at, id)');
END $$;

-- T6: the subject is the vendor's own first letter's, never the other vendor's.
DO $$ DECLARE s text; BEGIN
  SELECT DISTINCT thread_subject INTO s FROM public.mail_thread_letters('11111111-1111-4111-8111-111111111111', 'gm:shared');
  PERFORM pg_temp.ok(s = 'Spring list', 'T6 subject from this vendor''s letters');
END $$;

-- T7: another house's letter under the same key never shows.
DO $$ DECLARE n int; BEGIN
  SELECT count(*) INTO n FROM public.mail_thread_letters('11111111-1111-4111-8111-111111111111', 'gm:shared')
   WHERE id = 'f0000000-0000-4000-8000-0000000000f1';
  PERFORM pg_temp.ok(n = 0, 'T7 tenant scope');
  SELECT count(*) INTO n FROM public.mail_thread_letters('99999999-9999-4999-8999-999999999999', 'gm:shared');
  PERFORM pg_temp.ok(n = 1, 'T7b the other house reads its own letter');
END $$;

-- T8: the thread list keeps the two vendors apart under the shared key.
DO $$ DECLARE n int; BEGIN
  SELECT count(*) INTO n FROM public.mail_thread_states('11111111-1111-4111-8111-111111111111', true, NULL)
   WHERE thread_key = 'gm:shared';
  PERFORM pg_temp.ok(n = 2, 'T8 one thread per (vendor, key)');
END $$;

-- T9: staff cannot call it; only the gateway's service role can.
DO $$ BEGIN
  PERFORM pg_temp.ok(NOT has_function_privilege('authenticated',
    'public.mail_thread_letters(uuid, text, uuid, boolean, timestamp with time zone, uuid, integer)', 'EXECUTE'), 'T9 not granted to authenticated');
  PERFORM pg_temp.ok(NOT has_function_privilege('anon',
    'public.mail_letter_rows(uuid, boolean, uuid)', 'EXECUTE'), 'T9b helper not granted to anon');
END $$;

-- ── Letters are counted once, and only letters (QA round 16, M-5) ──────────
-- House H3 (its own, so the counts are exact), timezone UTC, all "today":
--   V3: one vendor letter delivered twice (same Message-ID, both doors),
--       then a bounce from mailer-daemon, then an auto-reply.
--   V6: one inbound letter the triage set aside (DISCARDED).
INSERT INTO public.restaurants (id, name, timezone)
VALUES ('33333333-3333-4333-8333-333333333333', 'Test house', 'UTC');
INSERT INTO public.procurement_conversations
  (id, restaurant_id, provider_id, direction, channel, message_text, status, thread_key, message_id, received_at, created_at, email_headers) VALUES
  ('d3000000-0000-4000-8000-000000000001', '33333333-3333-4333-8333-333333333333', 'c0000000-0000-4000-8000-000000000003',
   'inbound', 'email', 'Our prices', 'RECEIVED', 'mid:v3', '<abc@v3.example>', now() - interval '3 seconds', now() - interval '3 seconds', '{"from":"Sales <sales@v3.example>"}'),
  ('d3000000-0000-4000-8000-000000000002', '33333333-3333-4333-8333-333333333333', 'c0000000-0000-4000-8000-000000000003',
   'inbound', 'email', 'Our prices', 'RECEIVED', 'mid:v3', ' <ABC@v3.example> ', now() - interval '3 seconds', now() - interval '2 seconds', '{"from":"Sales <sales@v3.example>"}'),
  ('d3000000-0000-4000-8000-000000000003', '33333333-3333-4333-8333-333333333333', 'c0000000-0000-4000-8000-000000000003',
   'inbound', 'email', 'Delivery Status Notification (Failure)', 'RECEIVED', 'mid:v3', '<bounce@mx.example>', now() - interval '1 second', now() - interval '1 second', '{"from":"Mail Delivery Subsystem <MAILER-DAEMON@mx.example>"}'),
  ('d3000000-0000-4000-8000-000000000004', '33333333-3333-4333-8333-333333333333', 'c0000000-0000-4000-8000-000000000003',
   'inbound', 'email', 'I am out of the office', 'RECEIVED', 'mid:v3', '<ooo@v3.example>', now(), now(), '{"from":"sales@v3.example","transport":{"autoSubmitted":true,"autoReplied":true}}'),
  ('d6000000-0000-4000-8000-000000000001', '33333333-3333-4333-8333-333333333333', 'c0000000-0000-4000-8000-000000000006',
   'inbound', 'email', 'Win a cruise', 'DISCARDED', 'mid:v6', '<spam@v6.example>', now() - interval '5 seconds', now() - interval '5 seconds', '{"from":"x@v6.example"}');
UPDATE public.procurement_conversations SET discard_reason = 'not a vendor letter'
 WHERE id = 'd6000000-0000-4000-8000-000000000001';

-- M1: one letter delivered twice is one letter in the thread list and page.
DO $$ DECLARE n bigint; ids uuid[]; BEGIN
  SELECT message_count INTO n FROM public.mail_thread_states('33333333-3333-4333-8333-333333333333', true, NULL)
   WHERE thread_key = 'mid:v3';
  PERFORM pg_temp.ok(n = 1, 'M1 a second copy and automatic mail are not counted as letters');
  SELECT array_agg(id ORDER BY id) INTO ids FROM public.mail_thread_letters('33333333-3333-4333-8333-333333333333', 'mid:v3');
  PERFORM pg_temp.ok(ids = ARRAY['d3000000-0000-4000-8000-000000000001'::uuid, 'd3000000-0000-4000-8000-000000000003'::uuid,
                                 'd3000000-0000-4000-8000-000000000004'::uuid],
                     'M1b the page shows the letter once, the first copy stored');
END $$;

-- M2: the bounce and the auto-reply stay on the page, named automatic.
DO $$ DECLARE a uuid[]; BEGIN
  SELECT array_agg(id ORDER BY id) INTO a FROM public.mail_thread_letters('33333333-3333-4333-8333-333333333333', 'mid:v3')
   WHERE automatic;
  PERFORM pg_temp.ok(a = ARRAY['d3000000-0000-4000-8000-000000000003'::uuid, 'd3000000-0000-4000-8000-000000000004'::uuid],
                     'M2 a bounce and an auto-reply are automatic');
END $$;

-- M3: the person's last line is the vendor's letter, not the auto-reply,
-- and an auto-reply never makes the house owe an answer by itself.
DO $$ DECLARE r record; BEGIN
  SELECT * INTO r FROM public.list_mail_people('33333333-3333-4333-8333-333333333333', true)
   WHERE provider_id = 'c0000000-0000-4000-8000-000000000003';
  PERFORM pg_temp.ok(r.last_line = 'Our prices', 'M3 last line is the letter, not automatic mail');
  PERFORM pg_temp.ok(r.waiting, 'M3b the vendor''s real letter still waits for an answer');
END $$;

-- M4: a letter that was set aside owes no answer.
DO $$ DECLARE w boolean; BEGIN
  SELECT waiting INTO w FROM public.list_mail_people('33333333-3333-4333-8333-333333333333', true)
   WHERE provider_id = 'c0000000-0000-4000-8000-000000000006';
  PERFORM pg_temp.ok(w IS FALSE, 'M4 a DISCARDED letter is not waiting');
END $$;

-- M5: the header counts letters in today: V3's letter once and V6's, never
-- the second copy, the bounce or the auto-reply.
DO $$ DECLARE s record; BEGIN
  SELECT * INTO s FROM public.mail_inbox_summary('33333333-3333-4333-8333-333333333333', true, 'UTC');
  PERFORM pg_temp.ok(s.in_today = 2, 'M5 in_today counts letters, once each (got ' || s.in_today || ')');
  PERFORM pg_temp.ok(s.waiting_people = 1, 'M5b one person waiting (got ' || s.waiting_people || ')');
  -- D6: the Letters strip's 30-day reply count is the same letters, by the
  -- same flag, as Mail's "in" — never the bounce, the auto-reply or the copy.
  PERFORM pg_temp.ok(s.in_30d = 2, 'M5c in_30d counts the same letters as in_today (got ' || s.in_30d || ')');
END $$;

-- M6 (D7): with no zone the house's day has no midnight, so both "today"
-- counts are unknown (NULL), never a UTC day's count; the 30-day figure needs
-- no zone and stays counted.
DO $$ DECLARE s record; BEGIN
  SELECT * INTO s FROM public.mail_inbox_summary('33333333-3333-4333-8333-333333333333', true, NULL);
  PERFORM pg_temp.ok(s.in_today IS NULL AND s.out_today IS NULL, 'M6 no zone: today''s counts are unknown, not 0');
  PERFORM pg_temp.ok(s.in_30d = 2, 'M6b no zone: the 30-day count is still counted (got ' || s.in_30d || ')');
  SELECT * INTO s FROM public.mail_inbox_summary('33333333-3333-4333-8333-333333333333', true, '  ');
  PERFORM pg_temp.ok(s.in_today IS NULL, 'M6c a blank zone is no zone');
END $$;

-- M7 (D6): a letter older than 30 days is out of the 30-day count.
INSERT INTO public.procurement_conversations
  (id, restaurant_id, provider_id, direction, channel, message_text, status, thread_key, message_id, received_at, created_at, email_headers) VALUES
  ('d7000000-0000-4000-8000-000000000001', '33333333-3333-4333-8333-333333333333', 'c0000000-0000-4000-8000-000000000007',
   'inbound', 'email', 'Old prices', 'RECEIVED', 'mid:v7', '<old@v7.example>', now() - interval '31 days', now() - interval '31 days', '{"from":"a@v7.example"}');
DO $$ DECLARE s record; BEGIN
  SELECT * INTO s FROM public.mail_inbox_summary('33333333-3333-4333-8333-333333333333', true, 'UTC');
  PERFORM pg_temp.ok(s.in_30d = 2, 'M7 a 31-day-old letter is not in the 30-day count (got ' || s.in_30d || ')');
END $$;
DELETE FROM public.procurement_conversations WHERE id = 'd7000000-0000-4000-8000-000000000001';

-- ── A vendor whose only letter has not left stays listed (QA round 16, HARM 1)
--   V4: one letter queued in its undo window, nothing else.
--   V5: one letter pulled back (HOUSE_CANCELLED: withheld from staff).
--   V3: a letter queued after its replies.
INSERT INTO public.procurement_conversations
  (id, restaurant_id, provider_id, direction, channel, message_text, status, thread_key, created_at, scheduled_send_at) VALUES
  ('d4000000-0000-4000-8000-000000000001', '33333333-3333-4333-8333-333333333333', 'c0000000-0000-4000-8000-000000000004',
   'outbound', 'email', E'Subject: First order\nPlease send 6 cases', 'HOUSE_QUEUED', 'q:v4', now() - interval '1 minute', now() + interval '1 minute'),
  ('d5000000-0000-4000-8000-000000000001', '33333333-3333-4333-8333-333333333333', 'c0000000-0000-4000-8000-000000000005',
   'outbound', 'email', 'Pulled back', 'HOUSE_CANCELLED', 'q:v5', now() - interval '2 minutes', NULL),
  ('d3000000-0000-4000-8000-000000000009', '33333333-3333-4333-8333-333333333333', 'c0000000-0000-4000-8000-000000000003',
   'outbound', 'email', 'Thank you, ordering', 'HOUSE_QUEUED', 'mid:v3', now() + interval '1 second', now() + interval '1 minute');

DO $$ DECLARE r record; BEGIN
  SELECT * INTO r FROM public.list_mail_people('33333333-3333-4333-8333-333333333333', true)
   WHERE provider_id = 'c0000000-0000-4000-8000-000000000004';
  PERFORM pg_temp.ok(r.provider_id IS NOT NULL, 'H1 a vendor with only a queued letter is listed');
  PERFORM pg_temp.ok(r.unsent_status = 'HOUSE_QUEUED', 'H1b its state is named');
  PERFORM pg_temp.ok(r.waiting IS FALSE AND r.last_direction = 'outbound', 'H1c never waiting');
  PERFORM pg_temp.ok(r.last_line = 'Please send 6 cases', 'H1d its line, Subject removed');
END $$;

DO $$ DECLARE n int; BEGIN
  SELECT count(*) INTO n FROM public.list_mail_people('33333333-3333-4333-8333-333333333333', true)
   WHERE provider_id = 'c0000000-0000-4000-8000-000000000005';
  PERFORM pg_temp.ok(n = 0, 'H2 a pulled-back letter stays withheld from staff');
  SELECT count(*) INTO n FROM public.list_mail_people('33333333-3333-4333-8333-333333333333', false)
   WHERE provider_id = 'c0000000-0000-4000-8000-000000000005' AND unsent_status = 'HOUSE_CANCELLED';
  PERFORM pg_temp.ok(n = 1, 'H2b the owner sees the vendor, pulled back');
END $$;

DO $$ DECLARE r record; BEGIN
  SELECT * INTO r FROM public.list_mail_people('33333333-3333-4333-8333-333333333333', true)
   WHERE provider_id = 'c0000000-0000-4000-8000-000000000003';
  PERFORM pg_temp.ok(r.unsent_status = 'HOUSE_QUEUED', 'H3 a queued letter after the replies is named');
  PERFORM pg_temp.ok(r.last_line = 'Our prices', 'H3b but the list line stays the last letter that passed');
END $$;

-- H4: waiting-only never lists an unsent-only vendor; the waiting page is a page.
DO $$ DECLARE n int; BEGIN
  SELECT count(*) INTO n FROM public.list_mail_people('33333333-3333-4333-8333-333333333333', true, true)
   WHERE provider_id = 'c0000000-0000-4000-8000-000000000004';
  PERFORM pg_temp.ok(n = 0, 'H4 waiting-only leaves out unsent-only vendors');
END $$;

-- ── Automatic is a bounce or an auto-reply, never a letter a person wrote ───
-- (audit follow-up on PR 951; migration mail_automatic_is_a_bounce_or_an_auto_reply)
-- House H4 (its own, so the counts are exact), timezone UTC, all "today":
--   V7: the house asked; the vendor answered from Outlook / Microsoft 365, so
--       the reply carries X-Auto-Response-Suppress (transport.autoSubmitted
--       true, autoReplied false).
--   V8: the vendor's ERP confirmed an order (Auto-Submitted: auto-generated).
--   V9: a price list, then a delivery status report from the vendor's own
--       server (multipart/report; delivery-status), not from mailer-daemon.
INSERT INTO public.restaurants (id, name, slug, timezone)
VALUES ('44444444-4444-4444-8444-444444444444', 'Test house 4', 'test-house-4', 'UTC');
INSERT INTO public.procurement_conversations
  (id, restaurant_id, provider_id, direction, channel, message_text, status, thread_key, message_id, received_at, sent_at, created_at, email_headers) VALUES
  ('d7000000-0000-4000-8000-000000000001', '44444444-4444-4444-8444-444444444444', 'c0000000-0000-4000-8000-000000000007',
   'outbound', 'email', 'Can you deliver Friday?', 'SENT', 'mid:v7', '<ask@house4.example>', NULL, now() - interval '4 seconds', now() - interval '4 seconds', '{}'),
  ('d7000000-0000-4000-8000-000000000002', '44444444-4444-4444-8444-444444444444', 'c0000000-0000-4000-8000-000000000007',
   'inbound', 'email', 'Yes, Friday works', 'RECEIVED', 'mid:v7', '<re@v7.example>', now() - interval '3 seconds', NULL, now() - interval '3 seconds',
   '{"from":"Ayse <ayse@v7.example>","transport":{"autoSubmitted":true,"autoReplied":false,"deliveryReport":false,"isAutomated":true}}'),
  ('d8000000-0000-4000-8000-000000000001', '44444444-4444-4444-8444-444444444444', 'c0000000-0000-4000-8000-000000000008',
   'inbound', 'email', 'Order 1042 confirmed', 'RECEIVED', 'mid:v8', '<erp@v8.example>', now() - interval '3 seconds', NULL, now() - interval '3 seconds',
   '{"from":"orders@v8.example","transport":{"autoSubmitted":true,"autoReplied":false,"deliveryReport":false}}'),
  ('d9000000-0000-4000-8000-000000000001', '44444444-4444-4444-8444-444444444444', 'c0000000-0000-4000-8000-000000000009',
   'inbound', 'email', 'Price list', 'RECEIVED', 'mid:v9', '<list@v9.example>', now() - interval '3 seconds', NULL, now() - interval '3 seconds',
   '{"from":"sales@v9.example"}'),
  ('d9000000-0000-4000-8000-000000000002', '44444444-4444-4444-8444-444444444444', 'c0000000-0000-4000-8000-000000000009',
   'inbound', 'email', 'Undeliverable: your message', 'RECEIVED', 'mid:v9', '<dsn@mx.v9.example>', now() - interval '1 second', NULL, now() - interval '1 second',
   '{"from":"Postmaster Service <service@mx.v9.example>","transport":{"autoSubmitted":true,"autoReplied":false,"deliveryReport":true}}');

-- A1: an Outlook reply is the vendor's letter: last line, and the house owes it.
DO $$ DECLARE r record; a boolean; BEGIN
  SELECT * INTO r FROM public.list_mail_people('44444444-4444-4444-8444-444444444444', true)
   WHERE provider_id = 'c0000000-0000-4000-8000-000000000007';
  PERFORM pg_temp.ok(r.last_line = 'Yes, Friday works', 'A1 a reply carrying X-Auto-Response-Suppress is the last line (got ' || coalesce(r.last_line, 'null') || ')');
  PERFORM pg_temp.ok(r.waiting, 'A1b and the house is waiting on it');
  SELECT automatic INTO a FROM public.mail_thread_letters('44444444-4444-4444-8444-444444444444', 'mid:v7')
   WHERE id = 'd7000000-0000-4000-8000-000000000002';
  PERFORM pg_temp.ok(a IS FALSE, 'A1c it is not labelled automatic');
END $$;

-- A2: an ERP confirmation (auto-generated) is a letter too.
DO $$ DECLARE r record; BEGIN
  SELECT * INTO r FROM public.list_mail_people('44444444-4444-4444-8444-444444444444', true)
   WHERE provider_id = 'c0000000-0000-4000-8000-000000000008';
  PERFORM pg_temp.ok(r.waiting AND r.last_line = 'Order 1042 confirmed', 'A2 an auto-generated confirmation is a letter');
END $$;

-- A3: a delivery report is automatic whoever it claims to be from.
DO $$ DECLARE r record; a boolean; BEGIN
  SELECT automatic INTO a FROM public.mail_thread_letters('44444444-4444-4444-8444-444444444444', 'mid:v9')
   WHERE id = 'd9000000-0000-4000-8000-000000000002';
  PERFORM pg_temp.ok(a IS TRUE, 'A3 a delivery status report is automatic');
  SELECT * INTO r FROM public.list_mail_people('44444444-4444-4444-8444-444444444444', true)
   WHERE provider_id = 'c0000000-0000-4000-8000-000000000009';
  PERFORM pg_temp.ok(r.last_line = 'Price list', 'A3b the last line is the letter, not the report');
END $$;

-- A4: today's letters in are the reply, the confirmation and the price list.
DO $$ DECLARE s record; BEGIN
  SELECT * INTO s FROM public.mail_inbox_summary('44444444-4444-4444-8444-444444444444', true, 'UTC');
  PERFORM pg_temp.ok(s.in_today = 3, 'A4 in_today counts the three letters, not the report (got ' || s.in_today || ')');
  PERFORM pg_temp.ok(s.waiting_people = 3, 'A4b three people waiting (got ' || s.waiting_people || ')');
END $$;

-- ── A bounce is read from the From's own mailbox (QA round 24, item 3b) ─────
-- (migration mail_automatic_reads_the_parsed_sender) House H5, vendor V10.
-- The raw-From test matched a display name or a comment that names
-- postmaster@ / mailer-daemon@, so a person's letter was hidden. The bridge
-- now writes transport.fromMailServer from the parsed From; a row stored
-- before that falls back to the raw From, anchored at its last address.
INSERT INTO public.restaurants (id, name, slug, timezone)
VALUES ('55555555-5555-4555-8555-555555555555', 'Test house 5', 'test-house-5', 'UTC');
INSERT INTO public.procurement_conversations
  (id, restaurant_id, provider_id, direction, channel, message_text, status, thread_key, message_id, received_at, sent_at, created_at, email_headers) VALUES
  ('d1e00000-0000-4000-8000-000000000001', '55555555-5555-4555-8555-555555555555', 'c0000000-0000-4000-8000-000000000010',
   'inbound', 'email', 'Prices for May', 'RECEIVED', 'mid:e1', '<e1@v10.example>', now() - interval '1 seconds', NULL, now() - interval '1 seconds',
   '{"from":"\"postmaster@x.example\" <ayse@v10.example>","transport":{"autoReplied":false,"deliveryReport":false,"fromMailServer":false}}'),
  ('d2e00000-0000-4000-8000-000000000002', '55555555-5555-4555-8555-555555555555', 'c0000000-0000-4000-8000-000000000010',
   'inbound', 'email', 'Old letter, display name', 'RECEIVED', 'mid:e2', '<e2@v10.example>', now() - interval '2 seconds', NULL, now() - interval '2 seconds',
   '{"from":"\"postmaster@x.example\" <ayse@v10.example>"}'),
  ('d3e00000-0000-4000-8000-000000000003', '55555555-5555-4555-8555-555555555555', 'c0000000-0000-4000-8000-000000000010',
   'inbound', 'email', 'Old bounce', 'RECEIVED', 'mid:e3', '<e3@v10.example>', now() - interval '3 seconds', NULL, now() - interval '3 seconds',
   '{"from":"Mail Delivery Subsystem <mailer-daemon@googlemail.com>"}'),
  ('d4e00000-0000-4000-8000-000000000004', '55555555-5555-4555-8555-555555555555', 'c0000000-0000-4000-8000-000000000010',
   'inbound', 'email', 'Old bounce, comment', 'RECEIVED', 'mid:e4', '<e4@v10.example>', now() - interval '4 seconds', NULL, now() - interval '4 seconds',
   '{"from":"MAILER-DAEMON@mx.v10.example (Mail Delivery System)"}'),
  ('d5e00000-0000-4000-8000-000000000005', '55555555-5555-4555-8555-555555555555', 'c0000000-0000-4000-8000-000000000010',
   'inbound', 'email', 'Flagged bounce', 'RECEIVED', 'mid:e5', '<e5@v10.example>', now() - interval '5 seconds', NULL, now() - interval '5 seconds',
   '{"from":"Mail System <x@mx.v10.example>","transport":{"fromMailServer":true}}'),
  ('d6e00000-0000-4000-8000-000000000006', '55555555-5555-4555-8555-555555555555', 'c0000000-0000-4000-8000-000000000010',
   'inbound', 'email', 'Malformed flag', 'RECEIVED', 'mid:e6', '<e6@v10.example>', now() - interval '6 seconds', NULL, now() - interval '6 seconds',
   '{"from":"Ayse <ayse@v10.example>","transport":{"fromMailServer":"yes"}}'),
  ('d7e00000-0000-4000-8000-000000000007', '55555555-5555-4555-8555-555555555555', 'c0000000-0000-4000-8000-000000000010',
   'inbound', 'email', 'Names nobody', 'RECEIVED', 'mid:e7', '<e7@v10.example>', now() - interval '7 seconds', NULL, now() - interval '7 seconds',
   '{"from":"mailer-daemon@a.example, ayse@v10.example","transport":{"fromMailServer":false}}'),
  ('d8e00000-0000-4000-8000-000000000008', '55555555-5555-4555-8555-555555555555', 'c0000000-0000-4000-8000-000000000010',
   'inbound', 'email', 'Old letter, comment', 'RECEIVED', 'mid:e8', '<e8@v10.example>', now() - interval '8 seconds', NULL, now() - interval '8 seconds',
   '{"from":"ayse@v10.example (postmaster@x.example)"}');

DO $$ DECLARE a boolean; BEGIN
  SELECT automatic INTO a FROM public.mail_thread_letters('55555555-5555-4555-8555-555555555555', 'mid:e1') WHERE id = 'd1e00000-0000-4000-8000-000000000001';
  PERFORM pg_temp.ok(a IS FALSE, 'P1 a person''s letter whose display name names postmaster (flag false) is a letter (got ' || coalesce(a::text, 'null') || ')');
  SELECT automatic INTO a FROM public.mail_thread_letters('55555555-5555-4555-8555-555555555555', 'mid:e2') WHERE id = 'd2e00000-0000-4000-8000-000000000002';
  PERFORM pg_temp.ok(a IS FALSE, 'P2 an old letter whose display name names postmaster (no flag) is a letter (got ' || coalesce(a::text, 'null') || ')');
  SELECT automatic INTO a FROM public.mail_thread_letters('55555555-5555-4555-8555-555555555555', 'mid:e3') WHERE id = 'd3e00000-0000-4000-8000-000000000003';
  PERFORM pg_temp.ok(a IS TRUE, 'P3 an old bounce from <mailer-daemon@...> (no flag) is automatic (got ' || coalesce(a::text, 'null') || ')');
  SELECT automatic INTO a FROM public.mail_thread_letters('55555555-5555-4555-8555-555555555555', 'mid:e4') WHERE id = 'd4e00000-0000-4000-8000-000000000004';
  PERFORM pg_temp.ok(a IS TRUE, 'P4 an old bounce from MAILER-DAEMON@... (comment) (no flag) is automatic (got ' || coalesce(a::text, 'null') || ')');
  SELECT automatic INTO a FROM public.mail_thread_letters('55555555-5555-4555-8555-555555555555', 'mid:e5') WHERE id = 'd5e00000-0000-4000-8000-000000000005';
  PERFORM pg_temp.ok(a IS TRUE, 'P5 a row the bridge flagged fromMailServer is automatic (got ' || coalesce(a::text, 'null') || ')');
  SELECT automatic INTO a FROM public.mail_thread_letters('55555555-5555-4555-8555-555555555555', 'mid:e6') WHERE id = 'd6e00000-0000-4000-8000-000000000006';
  PERFORM pg_temp.ok(a IS FALSE, 'P6 a malformed flag neither throws nor hides a letter (got ' || coalesce(a::text, 'null') || ')');
  SELECT automatic INTO a FROM public.mail_thread_letters('55555555-5555-4555-8555-555555555555', 'mid:e7') WHERE id = 'd7e00000-0000-4000-8000-000000000007';
  PERFORM pg_temp.ok(a IS FALSE, 'P7 a From that names nobody, flagged false, is a letter (got ' || coalesce(a::text, 'null') || ')');
  SELECT automatic INTO a FROM public.mail_thread_letters('55555555-5555-4555-8555-555555555555', 'mid:e8') WHERE id = 'd8e00000-0000-4000-8000-000000000008';
  PERFORM pg_temp.ok(a IS FALSE, 'P8 an old letter whose comment names postmaster (no flag) is a letter (got ' || coalesce(a::text, 'null') || ')');
END $$;

-- P9: the house is waiting on the five letters, never on the three bounces.
DO $$ DECLARE s record; BEGIN
  SELECT * INTO s FROM public.mail_inbox_summary('55555555-5555-4555-8555-555555555555', true, 'UTC');
  PERFORM pg_temp.ok(s.in_today = 5, 'P9 in_today counts the five letters, not the bounces (got ' || s.in_today || ')');
END $$;

-- ── A letter can need no reply (r28 mail audit, gap 4) ──────────────────────
-- House H4 (UTC). Vendor V8, thread gm:nr, in the thread's own order:
--   n1 in  09:00  "Can you confirm?"      (answered by n2)
--   n2 out 10:00  "Confirmed"
--   n3 in  11:00  "Thanks!"
--   n4 in  11:00  "See you Friday"         same time as n3, larger id: after it
-- V8 also has thread gm:other (o1 in 08:00). V9 shares the key gm:nr (p1 in
-- 10:30, before V8's marks). V10 has one thread (q1 in 07:00). House H5 has V8's key too (z1).
ALTER TABLE public.mail_letter_no_reply_marks DROP CONSTRAINT IF EXISTS mail_letter_no_reply_marks_restaurant_id_fkey;
INSERT INTO public.restaurants (id, name, slug, timezone) VALUES
  ('48484848-4848-4848-8848-484848484848', 'No reply house', 'no-reply-house-test', 'UTC');
INSERT INTO public.procurement_conversations
  (id, restaurant_id, provider_id, direction, channel, message_text, status, thread_key, received_at, sent_at, created_at, email_headers) VALUES
  ('e8000000-0000-4000-8000-000000000001', '48484848-4848-4848-8848-484848484848', 'c0000000-0000-4000-8000-000000000008',
   'inbound', 'email', 'Can you confirm?', 'RECEIVED', 'gm:nr', '2027-02-01 09:00+00', NULL, '2027-02-01 09:00+00', '{}'),
  ('e8000000-0000-4000-8000-000000000002', '48484848-4848-4848-8848-484848484848', 'c0000000-0000-4000-8000-000000000008',
   'outbound', 'email', 'Confirmed', 'SENT', 'gm:nr', NULL, '2027-02-01 10:00+00', '2027-02-01 10:00+00', '{}'),
  ('e8000000-0000-4000-8000-000000000003', '48484848-4848-4848-8848-484848484848', 'c0000000-0000-4000-8000-000000000008',
   'inbound', 'email', 'Thanks!', 'RECEIVED', 'gm:nr', '2027-02-01 11:00+00', NULL, '2027-02-01 11:00+00', '{}'),
  ('e8000000-0000-4000-8000-000000000004', '48484848-4848-4848-8848-484848484848', 'c0000000-0000-4000-8000-000000000008',
   'inbound', 'email', 'See you Friday', 'RECEIVED', 'gm:nr', '2027-02-01 11:00+00', NULL, '2027-02-01 11:00+00', '{}'),
  ('e8000000-0000-4000-8000-0000000000a1', '48484848-4848-4848-8848-484848484848', 'c0000000-0000-4000-8000-000000000008',
   'inbound', 'email', 'Another question', 'RECEIVED', 'gm:other', '2027-02-01 08:00+00', NULL, '2027-02-01 08:00+00', '{}'),
  ('e9000000-0000-4000-8000-000000000001', '48484848-4848-4848-8848-484848484848', 'c0000000-0000-4000-8000-000000000009',
   'inbound', 'email', 'Other vendor, same key', 'RECEIVED', 'gm:nr', '2027-02-01 10:30+00', NULL, '2027-02-01 10:30+00', '{}'),
  ('ea000000-0000-4000-8000-000000000001', '48484848-4848-4848-8848-484848484848', 'c0000000-0000-4000-8000-00000000000a',
   'inbound', 'email', 'Price list', 'RECEIVED', 'gm:v10', '2027-02-01 07:00+00', NULL, '2027-02-01 07:00+00', '{}'),
  ('e5000000-0000-4000-8000-000000000001', '55555555-5555-4555-8555-555555555555', 'c0000000-0000-4000-8000-000000000008',
   'inbound', 'email', 'Other house', 'RECEIVED', 'gm:nr', '2027-02-01 13:00+00', NULL, '2027-02-01 13:00+00', '{}');

-- NR1: before any mark the thread waits since n3, the first letter after n2.
DO $$ DECLARE r record; s record; BEGIN
  SELECT * INTO r FROM public.mail_thread_states('48484848-4848-4848-8848-484848484848', true, NULL)
   WHERE provider_id = 'c0000000-0000-4000-8000-000000000008' AND thread_key = 'gm:nr';
  PERFORM pg_temp.ok(r.waiting AND r.waiting_since = '2027-02-01 11:00+00', 'NR1 unmarked thread waits since n3');
  SELECT * INTO s FROM public.mail_inbox_summary('48484848-4848-4848-8848-484848484848', true, 'UTC');
  PERFORM pg_temp.ok(s.waiting_people = 3, 'NR1b three people wait (got ' || s.waiting_people || ')');
END $$;

-- NR2: what may be marked: only a letter of this house that it received.
DO $$ BEGIN
  PERFORM pg_temp.ok(public.mail_letter_mark_no_reply('48484848-4848-4848-8848-484848484848',
    'e8000000-0000-4000-8000-000000000002') = 'not_received', 'NR2 a letter the house sent cannot be marked');
  PERFORM pg_temp.ok(public.mail_letter_mark_no_reply('48484848-4848-4848-8848-484848484848',
    'e5000000-0000-4000-8000-000000000001') = 'not_found', 'NR2b another house''s letter is not found');
  PERFORM pg_temp.ok(public.mail_letter_mark_no_reply('48484848-4848-4848-8848-484848484848',
    'e0000000-0000-4000-8000-0000000000ff') = 'not_found', 'NR2c an unknown letter is not found');
  PERFORM pg_temp.ok(NOT EXISTS (SELECT 1 FROM public.mail_letter_no_reply_marks), 'NR2d no refused mark was written');
END $$;

-- NR3: marking n3 settles n3 and the earlier n1, never n4 (same time, after it).
DO $$ DECLARE r record; o record; BEGIN
  PERFORM pg_temp.ok(public.mail_letter_mark_no_reply('48484848-4848-4848-8848-484848484848',
    'e8000000-0000-4000-8000-000000000003', 'b0000000-0000-4000-8000-0000000000aa') = 'marked', 'NR3 n3 marked');
  SELECT bool_or(owes) FILTER (WHERE id = 'e8000000-0000-4000-8000-000000000001') AS n1,
         bool_or(owes) FILTER (WHERE id = 'e8000000-0000-4000-8000-000000000003') AS n3,
         bool_or(owes) FILTER (WHERE id = 'e8000000-0000-4000-8000-000000000004') AS n4
    INTO o FROM public.mail_letter_rows('48484848-4848-4848-8848-484848484848', true, NULL);
  PERFORM pg_temp.ok(o.n1 IS FALSE AND o.n3 IS FALSE, 'NR3b n1 and n3 owe nothing');
  PERFORM pg_temp.ok(o.n4, 'NR3c n4, after n3 in the thread''s order, still owes');
  SELECT * INTO r FROM public.mail_thread_states('48484848-4848-4848-8848-484848484848', true, NULL)
   WHERE provider_id = 'c0000000-0000-4000-8000-000000000008' AND thread_key = 'gm:nr';
  PERFORM pg_temp.ok(r.waiting, 'NR3d the thread still waits on n4');
END $$;

-- NR4: marking n4 too settles the thread, and only that thread.
DO $$ DECLARE r record; p record; v9 boolean; s record; tw boolean; BEGIN
  PERFORM pg_temp.ok(public.mail_letter_mark_no_reply('48484848-4848-4848-8848-484848484848',
    'e8000000-0000-4000-8000-000000000004') = 'marked', 'NR4 n4 marked');
  PERFORM pg_temp.ok(public.mail_letter_mark_no_reply('48484848-4848-4848-8848-484848484848',
    'e8000000-0000-4000-8000-000000000004') = 'marked', 'NR4b marking twice is still marked');
  PERFORM pg_temp.ok((SELECT count(*) FROM public.mail_letter_no_reply_marks) = 2, 'NR4c one mark per letter');
  SELECT * INTO r FROM public.mail_thread_states('48484848-4848-4848-8848-484848484848', true, NULL)
   WHERE provider_id = 'c0000000-0000-4000-8000-000000000008' AND thread_key = 'gm:nr';
  PERFORM pg_temp.ok(r.waiting IS FALSE AND r.waiting_since IS NULL, 'NR4d the thread no longer waits');
  PERFORM pg_temp.ok(r.message_count = 4 AND r.last_direction = 'inbound', 'NR4e its letters are all still there');
  SELECT * INTO p FROM public.list_mail_people('48484848-4848-4848-8848-484848484848', true)
   WHERE provider_id = 'c0000000-0000-4000-8000-000000000008';
  PERFORM pg_temp.ok(p.waiting AND p.waiting_since = '2027-02-01 08:00+00', 'NR4f V8''s other thread still waits');
  SELECT waiting INTO v9 FROM public.mail_thread_states('48484848-4848-4848-8848-484848484848', true, NULL)
   WHERE provider_id = 'c0000000-0000-4000-8000-000000000009' AND thread_key = 'gm:nr';
  PERFORM pg_temp.ok(v9, 'NR4g another vendor under the same key still waits');
  SELECT DISTINCT thread_waiting INTO tw FROM public.mail_thread_letters('48484848-4848-4848-8848-484848484848', 'gm:nr',
    'c0000000-0000-4000-8000-000000000008', true);
  PERFORM pg_temp.ok(tw IS FALSE, 'NR4h the thread page says it is not waiting');
  PERFORM pg_temp.ok((SELECT count(*) FROM public.mail_thread_letters('48484848-4848-4848-8848-484848484848', 'gm:nr',
    'c0000000-0000-4000-8000-000000000008', true) WHERE no_reply_marked_at IS NOT NULL) = 2, 'NR4i the page names the two marked letters');
END $$;

-- NR5: marking V10's only letter takes V10 off the header count.
DO $$ DECLARE s record; BEGIN
  PERFORM public.mail_letter_mark_no_reply('48484848-4848-4848-8848-484848484848', 'ea000000-0000-4000-8000-000000000001');
  SELECT * INTO s FROM public.mail_inbox_summary('48484848-4848-4848-8848-484848484848', true, 'UTC');
  PERFORM pg_temp.ok(s.waiting_people = 2, 'NR5 the header counts two waiting (got ' || s.waiting_people || ')');
  PERFORM pg_temp.ok(s.oldest_wait_at = '2027-02-01 08:00+00', 'NR5b the oldest wait is no longer V10''s');
  PERFORM pg_temp.ok((SELECT count(*) FROM public.list_mail_people('48484848-4848-4848-8848-484848484848', true, true)
    WHERE provider_id = 'c0000000-0000-4000-8000-00000000000a') = 0, 'NR5c V10 is off the waiting list');
END $$;

-- NR6: a mark is never another house's: H5 marks its own letter under the
-- same vendor and key, and a later H4 letter still waits.
INSERT INTO public.procurement_conversations
  (id, restaurant_id, provider_id, direction, channel, message_text, status, thread_key, received_at, sent_at, created_at, email_headers) VALUES
  ('e8000000-0000-4000-8000-000000000005', '48484848-4848-4848-8848-484848484848', 'c0000000-0000-4000-8000-000000000008',
   'inbound', 'email', 'One more thing', 'RECEIVED', 'gm:nr', '2027-02-01 12:30+00', NULL, '2027-02-01 12:30+00', '{}'),
  -- A letter the house has queued but not sent is newer, and answers nothing yet.
  ('e8000000-0000-4000-8000-000000000006', '48484848-4848-4848-8848-484848484848', 'c0000000-0000-4000-8000-000000000008',
   'outbound', 'email', 'Let me check', 'HOUSE_QUEUED', 'gm:nr', NULL, NULL, '2027-02-01 12:45+00', '{}');
DO $$ DECLARE r record; tw boolean; BEGIN
  PERFORM pg_temp.ok(public.mail_letter_mark_no_reply('55555555-5555-4555-8555-555555555555',
    'e5000000-0000-4000-8000-000000000001') = 'marked', 'NR6 the other house marks its own letter');
  SELECT * INTO r FROM public.mail_thread_states('48484848-4848-4848-8848-484848484848', true, NULL)
   WHERE provider_id = 'c0000000-0000-4000-8000-000000000008' AND thread_key = 'gm:nr';
  PERFORM pg_temp.ok(r.waiting AND r.waiting_since = '2027-02-01 12:30+00',
    'NR6b a letter after the mark waits again, from that letter, whatever another house marked');
  SELECT DISTINCT thread_waiting INTO tw FROM public.mail_thread_letters('48484848-4848-4848-8848-484848484848', 'gm:nr',
    'c0000000-0000-4000-8000-000000000008', false);
  PERFORM pg_temp.ok(tw, 'NR6c the thread page says it waits again, a queued letter after it or not');
END $$;

-- NR7: taking a mark back.
DO $$ DECLARE o record; BEGIN
  PERFORM pg_temp.ok(public.mail_letter_unmark_no_reply('55555555-5555-4555-8555-555555555555',
    'e8000000-0000-4000-8000-000000000004') = 'not_found', 'NR7 another house cannot take H4''s mark back');
  PERFORM pg_temp.ok(public.mail_letter_unmark_no_reply('48484848-4848-4848-8848-484848484848',
    'e8000000-0000-4000-8000-000000000004') = 'unmarked', 'NR7b n4''s mark taken back');
  PERFORM pg_temp.ok(public.mail_letter_unmark_no_reply('48484848-4848-4848-8848-484848484848',
    'e8000000-0000-4000-8000-000000000004') = 'not_marked', 'NR7c twice: nothing to take back');
  SELECT bool_or(owes) FILTER (WHERE id = 'e8000000-0000-4000-8000-000000000003') AS n3,
         bool_or(owes) FILTER (WHERE id = 'e8000000-0000-4000-8000-000000000004') AS n4
    INTO o FROM public.mail_letter_rows('48484848-4848-4848-8848-484848484848', true, NULL);
  PERFORM pg_temp.ok(o.n4 AND o.n3 IS FALSE, 'NR7d n4 owes again; n3''s own mark still holds');
  PERFORM pg_temp.ok((SELECT count(*) FROM public.mail_letter_no_reply_marks
    WHERE conversation_id = 'e5000000-0000-4000-8000-000000000001') = 1, 'NR7e the other house''s mark is untouched');
END $$;

-- NR8: only the gateway reaches the marks.
DO $$ BEGIN
  PERFORM pg_temp.ok(NOT has_table_privilege('authenticated', 'public.mail_letter_no_reply_marks', 'SELECT'),
    'NR8 the marks are not readable by authenticated');
  PERFORM pg_temp.ok(NOT has_function_privilege('authenticated',
    'public.mail_letter_mark_no_reply(uuid, uuid, uuid)', 'EXECUTE'), 'NR8b marking is not granted to authenticated');
  PERFORM pg_temp.ok(NOT has_function_privilege('anon',
    'public.mail_letter_unmark_no_reply(uuid, uuid)', 'EXECUTE'), 'NR8c unmarking is not granted to anon');
  PERFORM pg_temp.ok((SELECT relrowsecurity FROM pg_class WHERE oid = 'public.mail_letter_no_reply_marks'::regclass),
    'NR8d row level security is on');
END $$;

-- ── A thread counts its letters, and the list can be searched (r28 mail gaps 14, 16) ──
-- House H6, its own. Vendors (providers rows, so the list has names):
--   P1 "Süt Evi":      s1 in "Our list", subject "Spring prices"; then a
--                      queued letter (not left) and a bounce, same thread.
--   P2 "Fish Co":      s2 in "The İstanbul van is late".
--   P3 "Bread 50% Ltd": s3 in "hello", on order PO-777 (snapshot only),
--                      DELIVERED: it owes nothing, so P3 is not waiting.
--   P4 "Wine Cellar":  s4 in "hi"; a HOUSE_DRAFT "credit claim secret".
--   P5 "Sut Copy":     a second copy (same Message-ID) holds "cheddar".
-- House H7 has P2's twin letter "Süt", which H6 must never find.
INSERT INTO public.restaurants (id, name, slug, timezone) VALUES
  ('66666666-6666-4666-8666-666666666666', 'Search house', 'search-house-test', 'UTC'),
  ('77777777-7777-4777-8777-777777777777', 'Other search house', 'other-search-house-test', 'UTC');
INSERT INTO public.providers (id, restaurant_id, name, primary_contact) VALUES
  ('c6000000-0000-4000-8000-000000000001', '66666666-6666-4666-8666-666666666666', 'Süt Evi', '{}'),
  ('c6000000-0000-4000-8000-000000000002', '66666666-6666-4666-8666-666666666666', 'Fish Co', '{}'),
  ('c6000000-0000-4000-8000-000000000003', '66666666-6666-4666-8666-666666666666', 'Bread 50% Ltd', '{}'),
  ('c6000000-0000-4000-8000-000000000004', '66666666-6666-4666-8666-666666666666', 'Wine Cellar', '{}'),
  ('c6000000-0000-4000-8000-000000000005', '66666666-6666-4666-8666-666666666666', 'Plain Dairy', '{}'),
  ('c7000000-0000-4000-8000-000000000001', '77777777-7777-4777-8777-777777777777', 'Elsewhere', '{}');
INSERT INTO public.procurement_conversations
  (id, restaurant_id, provider_id, direction, channel, message_text, status, thread_key, message_id,
   order_number_snapshot, received_at, sent_at, created_at, email_headers) VALUES
  ('f6000000-0000-4000-8000-000000000001', '66666666-6666-4666-8666-666666666666', 'c6000000-0000-4000-8000-000000000001',
   'inbound', 'email', 'Our list', 'RECEIVED', 'mid:s1', '<s1@a>', NULL, '2027-03-01 09:00+00', NULL, '2027-03-01 09:00+00', '{"subject":"Spring prices"}'),
  ('f6000000-0000-4000-8000-000000000002', '66666666-6666-4666-8666-666666666666', 'c6000000-0000-4000-8000-000000000001',
   'outbound', 'email', 'Not left yet', 'HOUSE_QUEUED', 'mid:s1', NULL, NULL, NULL, NULL, '2027-03-01 09:30+00', '{}'),
  ('f6000000-0000-4000-8000-000000000003', '66666666-6666-4666-8666-666666666666', 'c6000000-0000-4000-8000-000000000001',
   'inbound', 'email', 'Undeliverable', 'RECEIVED', 'mid:s1', '<b@mx>', NULL, '2027-03-01 09:40+00', NULL, '2027-03-01 09:40+00', '{"from":"MAILER-DAEMON@mx.example"}'),
  ('f6000000-0000-4000-8000-000000000004', '66666666-6666-4666-8666-666666666666', 'c6000000-0000-4000-8000-000000000002',
   'inbound', 'email', 'The İstanbul van is late', 'RECEIVED', 'mid:s2', '<s2@a>', NULL, '2027-03-01 08:00+00', NULL, '2027-03-01 08:00+00', '{}'),
  ('f6000000-0000-4000-8000-000000000005', '66666666-6666-4666-8666-666666666666', 'c6000000-0000-4000-8000-000000000003',
   'inbound', 'email', 'hello', 'DELIVERED', 'mid:s3', '<s3@a>', 'PO-777', '2027-03-01 07:00+00', NULL, '2027-03-01 07:00+00', '{}'),
  ('f6000000-0000-4000-8000-000000000006', '66666666-6666-4666-8666-666666666666', 'c6000000-0000-4000-8000-000000000004',
   'inbound', 'email', 'hi', 'RECEIVED', 'mid:s4', '<s4@a>', NULL, '2027-03-01 06:00+00', NULL, '2027-03-01 06:00+00', '{}'),
  ('f6000000-0000-4000-8000-000000000007', '66666666-6666-4666-8666-666666666666', 'c6000000-0000-4000-8000-000000000004',
   'outbound', 'email', 'credit claim secret', 'HOUSE_DRAFT', 'mid:s4', NULL, NULL, NULL, NULL, '2027-03-01 06:30+00', '{}'),
  ('f6000000-0000-4000-8000-000000000008', '66666666-6666-4666-8666-666666666666', 'c6000000-0000-4000-8000-000000000005',
   'inbound', 'email', 'butter', 'RECEIVED', 'mid:s5', '<s5@a>', NULL, '2027-03-01 05:00+00', NULL, '2027-03-01 05:00+00', '{}'),
  ('f6000000-0000-4000-8000-000000000009', '66666666-6666-4666-8666-666666666666', 'c6000000-0000-4000-8000-000000000005',
   'inbound', 'email', 'butter and cheddar', 'RECEIVED', 'mid:s5', '<S5@a>', NULL, '2027-03-01 05:00+00', NULL, '2027-03-01 05:05+00', '{}'),
  ('f7000000-0000-4000-8000-000000000001', '77777777-7777-4777-8777-777777777777', 'c7000000-0000-4000-8000-000000000001',
   'inbound', 'email', 'Süt and wine', 'RECEIVED', 'mid:z7', '<z7@a>', NULL, '2027-03-01 09:00+00', NULL, '2027-03-01 09:00+00', '{}');

-- LC1: a thread counts the letters that came or went, not the queued one.
DO $$ DECLARE r record; BEGIN
  SELECT * INTO r FROM public.mail_thread_states('66666666-6666-4666-8666-666666666666', true, NULL)
   WHERE thread_key = 'mid:s1';
  PERFORM pg_temp.ok(r.letter_count = 1, 'LC1 a queued letter and a bounce are not counted as letters');
  PERFORM pg_temp.ok(r.message_count = 2, 'LC1b message_count still holds every row that is not automatic');
  SELECT * INTO r FROM public.list_mail_threads('66666666-6666-4666-8666-666666666666',
    'c6000000-0000-4000-8000-000000000001', true);
  PERFORM pg_temp.ok(r.letter_count = 1 AND r.message_count = 2, 'LC1c the thread list carries both counts');
  SELECT * INTO r FROM public.list_mail_threads('66666666-6666-4666-8666-666666666666',
    'c6000000-0000-4000-8000-000000000004', false);
  PERFORM pg_temp.ok(r.letter_count = 1 AND r.message_count = 2, 'LC1d an owner''s draft is on the thread, not one of its letters');
END $$;

-- S1: the search finds by name, accents and dotted I folded.
DO $$ DECLARE ks text[]; BEGIN
  SELECT array_agg(key ORDER BY key) INTO ks FROM public.list_mail_people(
    '66666666-6666-4666-8666-666666666666', true, false, NULL, NULL, 50, 'SUT');
  PERFORM pg_temp.ok(ks = ARRAY['vendor:c6000000-0000-4000-8000-000000000001'], 'S1 "SUT" finds Süt Evi by name, and no other house');
  SELECT array_agg(key) INTO ks FROM public.list_mail_people(
    '66666666-6666-4666-8666-666666666666', true, false, NULL, NULL, 50, 'istanbul');
  PERFORM pg_temp.ok(ks = ARRAY['vendor:c6000000-0000-4000-8000-000000000002'], 'S1b "istanbul" finds a letter that says İstanbul');
END $$;

-- S2: by a thread subject and by an order number.
DO $$ DECLARE ks text[]; BEGIN
  SELECT array_agg(key) INTO ks FROM public.list_mail_people(
    '66666666-6666-4666-8666-666666666666', true, false, NULL, NULL, 50, '  spring PRICES ');
  PERFORM pg_temp.ok(ks = ARRAY['vendor:c6000000-0000-4000-8000-000000000001'], 'S2 a subject is found, trimmed and folded');
  SELECT array_agg(key) INTO ks FROM public.list_mail_people(
    '66666666-6666-4666-8666-666666666666', true, false, NULL, NULL, 50, 'po-777');
  PERFORM pg_temp.ok(ks = ARRAY['vendor:c6000000-0000-4000-8000-000000000003'], 'S2b an order number is found');
END $$;

-- S3: % and _ are plain characters, never wildcards.
DO $$ DECLARE ks text[]; BEGIN
  SELECT array_agg(key) INTO ks FROM public.list_mail_people(
    '66666666-6666-4666-8666-666666666666', true, false, NULL, NULL, 50, '50%');
  PERFORM pg_temp.ok(ks = ARRAY['vendor:c6000000-0000-4000-8000-000000000003'], 'S3 "50%" finds the name holding it');
  SELECT array_agg(key) INTO ks FROM public.list_mail_people(
    '66666666-6666-4666-8666-666666666666', true, false, NULL, NULL, 50, '%');
  PERFORM pg_temp.ok(ks = ARRAY['vendor:c6000000-0000-4000-8000-000000000003'], 'S3b a bare "%" is not "everyone"');
  SELECT array_agg(key) INTO ks FROM public.list_mail_people(
    '66666666-6666-4666-8666-666666666666', true, false, NULL, NULL, 50, 'h_');
  PERFORM pg_temp.ok(ks IS NULL, 'S3c "_" matches only an underscore');
END $$;

-- S4: a withheld draft is not searched for staff, and is for an owner.
DO $$ DECLARE ks text[]; BEGIN
  SELECT array_agg(key) INTO ks FROM public.list_mail_people(
    '66666666-6666-4666-8666-666666666666', true, false, NULL, NULL, 50, 'credit claim');
  PERFORM pg_temp.ok(ks IS NULL, 'S4 staff do not find a word that is only in a withheld draft');
  SELECT array_agg(key) INTO ks FROM public.list_mail_people(
    '66666666-6666-4666-8666-666666666666', false, false, NULL, NULL, 50, 'credit claim');
  PERFORM pg_temp.ok(ks = ARRAY['vendor:c6000000-0000-4000-8000-000000000004'], 'S4b an owner finds it');
END $$;

-- S5: a second copy of a letter is not searched; the letter itself is.
DO $$ DECLARE ks text[]; BEGIN
  SELECT array_agg(key) INTO ks FROM public.list_mail_people(
    '66666666-6666-4666-8666-666666666666', true, false, NULL, NULL, 50, 'cheddar');
  PERFORM pg_temp.ok(ks IS NULL, 'S5 words only in a second copy find no one');
  SELECT array_agg(key) INTO ks FROM public.list_mail_people(
    '66666666-6666-4666-8666-666666666666', true, false, NULL, NULL, 50, 'butter');
  PERFORM pg_temp.ok(ks = ARRAY['vendor:c6000000-0000-4000-8000-000000000005'], 'S5b the letter''s own words do');
END $$;

-- S6: no search, a blank one and a search with the waiting chip.
DO $$ DECLARE n int; ks text[]; BEGIN
  SELECT count(*) INTO n FROM public.list_mail_people('66666666-6666-4666-8666-666666666666', true, false, NULL, NULL, 50, NULL);
  PERFORM pg_temp.ok(n = 5, 'S6 no search lists everyone');
  SELECT count(*) INTO n FROM public.list_mail_people('66666666-6666-4666-8666-666666666666', true, false, NULL, NULL, 50, '   ');
  PERFORM pg_temp.ok(n = 5, 'S6b a blank search lists everyone');
  SELECT count(*) INTO n FROM public.list_mail_people('66666666-6666-4666-8666-666666666666');
  PERFORM pg_temp.ok(n = 5, 'S6c the old call, with no search argument, still works');
  SELECT array_agg(key) INTO ks FROM public.list_mail_people(
    '66666666-6666-4666-8666-666666666666', true, true, NULL, NULL, 50, 'hello');
  PERFORM pg_temp.ok(ks IS NULL, 'S6d a search with Waiting on you keeps both filters (P3 is not waiting)');
  SELECT array_agg(key) INTO ks FROM public.list_mail_people(
    '66666666-6666-4666-8666-666666666666', true, true, NULL, NULL, 50, 'late');
  PERFORM pg_temp.ok(ks = ARRAY['vendor:c6000000-0000-4000-8000-000000000002'], 'S6e a waiting vendor is found with the chip on');
END $$;

-- S7: what was typed is cut at 100 characters; the fold and the grants.
UPDATE public.procurement_conversations SET message_text = 'butter ' || repeat('x', 100) || 'y'
 WHERE id = 'f6000000-0000-4000-8000-000000000008';
DO $$ DECLARE ks text[]; BEGIN
  SELECT array_agg(key) INTO ks FROM public.list_mail_people(
    '66666666-6666-4666-8666-666666666666', true, false, NULL, NULL, 50, repeat('x', 100) || 'q');
  PERFORM pg_temp.ok(ks = ARRAY['vendor:c6000000-0000-4000-8000-000000000005'], 'S7 only the first 100 characters are searched');
  PERFORM pg_temp.ok(public.mail_fold('İSTANBUL Çığ Şöför') = 'istanbul cig sofor', 'S7 the fold reads Turkish letters as plain ones');
  PERFORM pg_temp.ok(NOT has_function_privilege('anon', 'public.mail_fold(text)', 'EXECUTE'), 'S7b the fold is not granted to anon');
  PERFORM pg_temp.ok(NOT has_function_privilege('authenticated',
    'public.list_mail_people(uuid, boolean, boolean, timestamp with time zone, text, integer, text, text, boolean, uuid)', 'EXECUTE'),
    'S7c the searching list is not granted to authenticated');
END $$;

-- S8: what was typed is matched as plain text, never as a pattern; each plain
-- letter stands for its accented and Turkish forms in upper and lower case.
DO $$ DECLARE ks text[]; ok_paren boolean; BEGIN
  SELECT array_agg(key) INTO ks FROM public.list_mail_people(
    '66666666-6666-4666-8666-666666666666', true, false, NULL, NULL, 50, 'fish.co');
  PERFORM pg_temp.ok(ks IS NULL, 'S8 a dot is a dot: "fish.co" does not find Fish Co');
  SELECT array_agg(key) INTO ks FROM public.list_mail_people(
    '66666666-6666-4666-8666-666666666666', true, false, NULL, NULL, 50, 'süt');
  PERFORM pg_temp.ok(ks = ARRAY['vendor:c6000000-0000-4000-8000-000000000001'], 'S8b "süt" typed with its accent finds Süt Evi');
  SELECT array_agg(key) INTO ks FROM public.list_mail_people(
    '66666666-6666-4666-8666-666666666666', true, false, NULL, NULL, 50, 'İSTANBUL');
  PERFORM pg_temp.ok(ks = ARRAY['vendor:c6000000-0000-4000-8000-000000000002'], 'S8c "İSTANBUL" typed in capitals finds the letter');
  BEGIN
    SELECT array_agg(key) INTO ks FROM public.list_mail_people(
      '66666666-6666-4666-8666-666666666666', true, false, NULL, NULL, 50, 'bread (50');
    ok_paren := ks IS NULL;
  EXCEPTION WHEN OTHERS THEN ok_paren := false;
  END;
  PERFORM pg_temp.ok(ok_paren, 'S8d an open bracket is searched plainly and does not fail');
  PERFORM pg_temp.ok('âçéğñöşıü' ~* public.mail_search_pattern('acegnosiu')
                 AND 'ÂÇÉĞÑÖŞİÜ' ~* public.mail_search_pattern('ACEGNOSIU'),
    'S8e every plain letter stands for its accented forms, both cases');
  PERFORM pg_temp.ok(public.mail_search_pattern('  ') IS NULL AND public.mail_search_pattern(NULL) IS NULL,
    'S8f a blank search is no search');
  PERFORM pg_temp.ok(NOT has_function_privilege('anon', 'public.mail_search_pattern(text)', 'EXECUTE'),
    'S8g the search pattern is not granted to anon');
END $$;

-- S9: the search does not care about case, in names, subjects and letters,
-- and an accented letter typed finds the plain one written.
UPDATE public.procurement_conversations SET email_headers = '{"subject":"Spring Prices"}'
 WHERE id = 'f6000000-0000-4000-8000-000000000001';
DO $$ DECLARE ks text[]; BEGIN
  SELECT array_agg(key) INTO ks FROM public.list_mail_people(
    '66666666-6666-4666-8666-666666666666', true, false, NULL, NULL, 50, 'fish co');
  PERFORM pg_temp.ok(ks = ARRAY['vendor:c6000000-0000-4000-8000-000000000002'], 'S9 "fish co" finds Fish Co by name');
  SELECT array_agg(key) INTO ks FROM public.list_mail_people(
    '66666666-6666-4666-8666-666666666666', true, false, NULL, NULL, 50, 'spring prices');
  PERFORM pg_temp.ok(ks = ARRAY['vendor:c6000000-0000-4000-8000-000000000001'], 'S9b "spring prices" finds the subject Spring Prices');
  SELECT array_agg(key) INTO ks FROM public.list_mail_people(
    '66666666-6666-4666-8666-666666666666', true, false, NULL, NULL, 50, 'the istanbul');
  PERFORM pg_temp.ok(ks = ARRAY['vendor:c6000000-0000-4000-8000-000000000002'], 'S9c "the istanbul" finds a letter that begins The İstanbul');
  SELECT array_agg(key) INTO ks FROM public.list_mail_people(
    '66666666-6666-4666-8666-666666666666', true, false, NULL, NULL, 50, 'PLÂİN');
  PERFORM pg_temp.ok(ks = ARRAY['vendor:c6000000-0000-4000-8000-000000000005'], 'S9d "PLÂİN" typed with accents finds Plain Dairy');
END $$;

-- ── The list line is worked out for the shown rows only (r35 mail, gap 12) ──
-- The thread states carry the newest visible letter's id, not its text; the
-- people list reads that one letter's preview after paging. These pin that the
-- id is the right letter and that the preview reads exactly as before.

-- P1: the thread's last letter is its vendor's letter, the first copy stored:
-- not the second copy, not the bounce or auto-reply, not the queued letter.
DO $$ DECLARE r record; BEGIN
  SELECT * INTO r FROM public.mail_thread_states('33333333-3333-4333-8333-333333333333', true, NULL)
   WHERE thread_key = 'mid:v3';
  PERFORM pg_temp.ok(r.last_id = 'd3000000-0000-4000-8000-000000000001'::uuid,
    'P1 the thread''s last letter is the vendor''s letter, not automatic mail or a queued letter');
END $$;

-- P2: the preview drops a leading Subject line, folds whitespace, keeps 160.
DO $$ BEGIN
  PERFORM pg_temp.ok(public.mail_preview(E'Subject: Order 12\n  Please   send\t\t6\n cases ') = 'Please send 6 cases',
    'P2 a leading Subject line is removed and whitespace folded');
  PERFORM pg_temp.ok(public.mail_preview(E'  subject: lower case\nBody') = 'Body',
    'P2b the Subject line is removed whatever its case and leading space');
  PERFORM pg_temp.ok(public.mail_preview(E'Hello\nSubject: not first') = 'Hello Subject: not first',
    'P2c only a leading Subject line is removed');
  PERFORM pg_temp.ok(public.mail_preview(repeat('x', 300)) = repeat('x', 160),
    'P2d the line is cut to 160 characters');
  PERFORM pg_temp.ok(public.mail_preview(NULL) IS NULL, 'P2e no text is no line');
  PERFORM pg_temp.ok(public.mail_preview('Subject: only') = '', 'P2f a letter of only a Subject line has an empty line');
  PERFORM pg_temp.ok(NOT has_function_privilege('anon', 'public.mail_preview(text)', 'EXECUTE')
                 AND NOT has_function_privilege('authenticated', 'public.mail_preview(text)', 'EXECUTE'),
    'P2g the preview is not granted to anon or signed-in callers');
END $$;

-- P3: a house draft written after the vendor's letter is never staff's line.
--   House A, vendor VA1: its letter at 09:00, a house draft at 10:00.
INSERT INTO public.procurement_conversations
  (id, restaurant_id, provider_id, direction, channel, message_text, status, thread_key, received_at, sent_at, created_at, email_headers) VALUES
  ('5e000000-0000-4000-8000-0000000000e1', '5e5e5e5e-5e5e-45e5-85e5-5e5e5e5e5e5e', '5e000000-0000-4000-8000-0000000000c1',
   'inbound', 'email', E'Subject: Prices\nHello there', 'DELIVERED', 'gm:p3', '2027-02-01 09:00+00', NULL, '2027-02-01 09:00+00', '{}'),
  ('5e000000-0000-4000-8000-0000000000e2', '5e5e5e5e-5e5e-45e5-85e5-5e5e5e5e5e5e', '5e000000-0000-4000-8000-0000000000c1',
   'outbound', 'email', 'Secret draft', 'HOUSE_DRAFT', 'gm:p3', NULL, NULL, '2027-02-01 10:00+00', '{}');
DO $$ DECLARE r record; BEGIN
  SELECT * INTO r FROM public.list_mail_people('5e5e5e5e-5e5e-45e5-85e5-5e5e5e5e5e5e', true)
   WHERE provider_id = '5e000000-0000-4000-8000-0000000000c1';
  PERFORM pg_temp.ok(r.last_line = 'Hello there', 'P3 a withheld draft is never staff''s line');
END $$;

-- P4: every row of a short page carries its own line, not its neighbour's.
DO $$ DECLARE ls text[]; BEGIN
  SELECT array_agg(last_line ORDER BY provider_id) INTO ls FROM public.list_mail_people(
    '33333333-3333-4333-8333-333333333333', true, false, NULL, NULL, 50)
   WHERE provider_id IN ('c0000000-0000-4000-8000-000000000003', 'c0000000-0000-4000-8000-000000000004');
  PERFORM pg_temp.ok(ls = ARRAY['Our prices', 'Please send 6 cases'], 'P4 each listed person carries their own line');
END $$;

-- P5-P7: a second vendor of house A, VA2, with three threads, all on 31 Jan
-- (older than VA1's letter of 1 Feb):
--   gm:p5a  its letter 09:00 (header key "Subject"), the house's reply 10:00
--   gm:p5b  its letter 08:00, the subject only in the letter's first line
--   gm:p5c  a house draft alone, 07:00
INSERT INTO public.procurement_conversations
  (id, restaurant_id, provider_id, direction, channel, message_text, status, thread_key, received_at, sent_at, created_at, email_headers) VALUES
  ('5e000000-0000-4000-8000-0000000000e3', '5e5e5e5e-5e5e-45e5-85e5-5e5e5e5e5e5e', '5e000000-0000-4000-8000-0000000000c2',
   'inbound', 'email', 'First', 'DELIVERED', 'gm:p5a', '2027-01-31 09:00+00', NULL, '2027-01-31 09:00+00', '{"Subject":"Capital key"}'),
  ('5e000000-0000-4000-8000-0000000000e4', '5e5e5e5e-5e5e-45e5-85e5-5e5e5e5e5e5e', '5e000000-0000-4000-8000-0000000000c2',
   'outbound', 'email', 'Second', 'SENT', 'gm:p5a', NULL, '2027-01-31 10:00+00', '2027-01-31 10:00+00', '{}'),
  ('5e000000-0000-4000-8000-0000000000e5', '5e5e5e5e-5e5e-45e5-85e5-5e5e5e5e5e5e', '5e000000-0000-4000-8000-0000000000c2',
   'inbound', 'email', E'Subject: From the letter\nOld thread', 'DELIVERED', 'gm:p5b', '2027-01-31 08:00+00', NULL, '2027-01-31 08:00+00', '{}'),
  ('5e000000-0000-4000-8000-0000000000e6', '5e5e5e5e-5e5e-45e5-85e5-5e5e5e5e5e5e', '5e000000-0000-4000-8000-0000000000c2',
   'outbound', 'email', 'Draft alone', 'HOUSE_DRAFT', 'gm:p5c', NULL, NULL, '2027-01-31 07:00+00', '{}');

-- P5: a thread's last letter is its newest one; a draft-only thread has none.
DO $$ DECLARE a uuid; b uuid; c_found boolean; c uuid; BEGIN
  SELECT last_id INTO a FROM public.mail_thread_states('5e5e5e5e-5e5e-45e5-85e5-5e5e5e5e5e5e', true, NULL) WHERE thread_key = 'gm:p5a';
  PERFORM pg_temp.ok(a = '5e000000-0000-4000-8000-0000000000e4'::uuid, 'P5 a thread''s last letter is its newest, not its first');
  SELECT last_id INTO b FROM public.mail_thread_states('5e5e5e5e-5e5e-45e5-85e5-5e5e5e5e5e5e', true, NULL) WHERE thread_key = 'gm:p5b';
  PERFORM pg_temp.ok(b = '5e000000-0000-4000-8000-0000000000e5'::uuid, 'P5b a one-letter thread''s last letter is that letter');
  SELECT true, last_id INTO c_found, c FROM public.mail_thread_states('5e5e5e5e-5e5e-45e5-85e5-5e5e5e5e5e5e', false, NULL) WHERE thread_key = 'gm:p5c';
  PERFORM pg_temp.ok(c_found AND c IS NULL, 'P5c a draft-only thread, read by an owner, names no last letter');
END $$;

-- P6: the line is the newest thread's newest letter; the page is the newest
-- people first, cut at the limit, and the line still read after the cut.
DO $$ DECLARE r record; ks text[]; ls text[]; BEGIN
  SELECT * INTO r FROM public.list_mail_people('5e5e5e5e-5e5e-45e5-85e5-5e5e5e5e5e5e', true)
   WHERE provider_id = '5e000000-0000-4000-8000-0000000000c2';
  PERFORM pg_temp.ok(r.last_line = 'Second' AND r.last_direction = 'outbound', 'P6 the line is the newest thread''s newest letter');
  SELECT array_agg(key), array_agg(last_line) INTO ks, ls FROM public.list_mail_people('5e5e5e5e-5e5e-45e5-85e5-5e5e5e5e5e5e', true);
  PERFORM pg_temp.ok(ks = ARRAY['vendor:5e000000-0000-4000-8000-0000000000c1', 'vendor:5e000000-0000-4000-8000-0000000000c2']
                 AND ls = ARRAY['Hello there', 'Second'], 'P6b newest person first, each with their own line');
  SELECT array_agg(key), array_agg(last_line) INTO ks, ls FROM public.list_mail_people(
    '5e5e5e5e-5e5e-45e5-85e5-5e5e5e5e5e5e', true, false, NULL, NULL, 1);
  PERFORM pg_temp.ok(ks = ARRAY['vendor:5e000000-0000-4000-8000-0000000000c1'] AND ls = ARRAY['Hello there'],
    'P6c a page of one is the newest person, with their line');
  SELECT array_agg(key), array_agg(last_line) INTO ks, ls FROM public.list_mail_people(
    '5e5e5e5e-5e5e-45e5-85e5-5e5e5e5e5e5e', true, false, '2027-02-01 09:00+00', 'vendor:5e000000-0000-4000-8000-0000000000c1', 1);
  PERFORM pg_temp.ok(ks = ARRAY['vendor:5e000000-0000-4000-8000-0000000000c2'] AND ls = ARRAY['Second'],
    'P6d the next page carries the next person''s line');
END $$;

-- P7: a thread's subject comes from a header keyed "Subject", or else from
-- the letter's own first line.
DO $$ DECLARE a text; b text; BEGIN
  SELECT subject INTO a FROM public.mail_thread_states('5e5e5e5e-5e5e-45e5-85e5-5e5e5e5e5e5e', true, NULL) WHERE thread_key = 'gm:p5a';
  SELECT subject INTO b FROM public.mail_thread_states('5e5e5e5e-5e5e-45e5-85e5-5e5e5e5e5e5e', true, NULL) WHERE thread_key = 'gm:p5b';
  PERFORM pg_temp.ok(a = 'Capital key', 'P7 a header keyed "Subject" names the thread');
  PERFORM pg_temp.ok(b = 'From the letter', 'P7b a Subject line in the letter names the thread');
END $$;

-- ---------------------------------------------------------------------------
-- Round 21 (QA on #942): the first nine checks left a page free to leak another
-- thread, tie on the wrong side, borrow another house's order, or ignore its
-- cap. Each check below fails a named change to mail_thread_letters.
-- All ids and times are synthetic; V1 = ...0001, V2 = ...0002, house H.
-- ---------------------------------------------------------------------------
SET LOCAL session_replication_role = replica;   -- no FKs for the order rows; reset below
INSERT INTO public.procurement_orders
  (id, order_number, restaurant_id, inventory_id, provider_id, quantity, bottles_total, final_price, total_cost, status) VALUES
  ('d1000000-0000-4000-8000-000000000001', 'PO-OWN',   '11111111-1111-4111-8111-111111111111', '33333333-3333-4333-8333-333333333333', 'c0000000-0000-4000-8000-000000000001', 1, 1, 1, 1, 'SENT'),
  ('d2000000-0000-4000-8000-000000000002', 'PO-OTHER', '99999999-9999-4999-8999-999999999999', '33333333-3333-4333-8333-333333333333', 'c0000000-0000-4000-8000-000000000001', 1, 1, 1, 1, 'SENT');
SET LOCAL session_replication_role = origin;

INSERT INTO public.procurement_conversations
  (id, restaurant_id, provider_id, direction, channel, message_text, status, thread_key, received_at, sent_at, created_at, email_headers, order_id, order_number_snapshot) VALUES
  -- t-other: V1's letter under a DIFFERENT key (must never ride along with gm:shared)
  ('a3000000-0000-4000-8000-0000000000a3', '11111111-1111-4111-8111-111111111111', 'c0000000-0000-4000-8000-000000000001',
   'inbound', 'email', 'Another thread', 'DELIVERED', 'gm:other', '2027-01-04 07:00+00', NULL, '2027-01-04 07:00+00', '{}', NULL, NULL),
  -- t-own: only V2 wrote under gm:own, but V1's earlier gm:other letter is the house's first from any vendor
  ('b3000000-0000-4000-8000-0000000000b3', '11111111-1111-4111-8111-111111111111', 'c0000000-0000-4000-8000-000000000002',
   'inbound', 'email', 'V2 alone here', 'DELIVERED', 'gm:own', '2027-01-08 09:00+00', NULL, '2027-01-08 09:00+00', '{}', NULL, NULL),
  -- t-tie: two vendors, same instant: the smaller id owns the bare key
  ('d3000000-0000-4000-8000-0000000000d1', '11111111-1111-4111-8111-111111111111', 'c0000000-0000-4000-8000-000000000001',
   'inbound', 'email', 'Tie V1', 'DELIVERED', 'gm:tiekey', '2027-01-09 09:00+00', NULL, '2027-01-09 09:00+00', '{}', NULL, NULL),
  ('d3000000-0000-4000-8000-0000000000d2', '11111111-1111-4111-8111-111111111111', 'c0000000-0000-4000-8000-000000000002',
   'inbound', 'email', 'Tie V2', 'DELIVERED', 'gm:tiekey', '2027-01-09 09:00+00', NULL, '2027-01-09 09:00+00', '{}', NULL, NULL),
  -- t-page: four letters, three sharing one instant (ids c1 < c2 < c3), one older (c0)
  ('c1000000-0000-4000-8000-0000000000c0', '11111111-1111-4111-8111-111111111111', 'c0000000-0000-4000-8000-000000000001',
   'inbound', 'email', 'older', 'DELIVERED', 'gm:page', '2027-01-10 08:00+00', NULL, '2027-01-10 08:00+00', '{}', NULL, NULL),
  ('c1000000-0000-4000-8000-0000000000c1', '11111111-1111-4111-8111-111111111111', 'c0000000-0000-4000-8000-000000000001',
   'inbound', 'email', 'tie 1', 'DELIVERED', 'gm:page', '2027-01-10 11:00+00', NULL, '2027-01-10 11:00+00', '{}', NULL, NULL),
  ('c1000000-0000-4000-8000-0000000000c2', '11111111-1111-4111-8111-111111111111', 'c0000000-0000-4000-8000-000000000001',
   'inbound', 'email', 'tie 2', 'DELIVERED', 'gm:page', '2027-01-10 11:00+00', NULL, '2027-01-10 11:00+00', '{}', NULL, NULL),
  ('c1000000-0000-4000-8000-0000000000c3', '11111111-1111-4111-8111-111111111111', 'c0000000-0000-4000-8000-000000000001',
   'inbound', 'email', 'tie 3', 'DELIVERED', 'gm:page', '2027-01-10 11:00+00', NULL, '2027-01-10 11:00+00', '{}', NULL, NULL),
  -- t-ordx: the letter names an order that belongs to ANOTHER house: only its own snapshot may speak
  ('e1000000-0000-4000-8000-0000000000e1', '11111111-1111-4111-8111-111111111111', 'c0000000-0000-4000-8000-000000000001',
   'inbound', 'email', 'foreign order', 'DELIVERED', 'gm:ordx', '2027-01-11 09:00+00', NULL, '2027-01-11 09:00+00', '{}',
   'd2000000-0000-4000-8000-000000000002', 'SNAP-X'),
  -- t-ordh: the letter names this house's own order: the live number and status speak
  ('e2000000-0000-4000-8000-0000000000e2', '11111111-1111-4111-8111-111111111111', 'c0000000-0000-4000-8000-000000000001',
   'inbound', 'email', 'own order', 'DELIVERED', 'gm:ordh', '2027-01-11 10:00+00', NULL, '2027-01-11 10:00+00', '{}',
   'd1000000-0000-4000-8000-000000000001', 'SNAP-STALE'),
  -- t-ordn: two letters name different (unknown) orders; the NEWEST one's order and snapshot are the thread's
  ('e3000000-0000-4000-8000-0000000000e3', '11111111-1111-4111-8111-111111111111', 'c0000000-0000-4000-8000-000000000001',
   'inbound', 'email', 'old order', 'DELIVERED', 'gm:ordn', '2027-01-12 08:00+00', NULL, '2027-01-12 08:00+00', '{}',
   'd4000000-0000-4000-8000-000000000004', 'S-OLD'),
  ('e3000000-0000-4000-8000-0000000000e4', '11111111-1111-4111-8111-111111111111', 'c0000000-0000-4000-8000-000000000001',
   'inbound', 'email', 'new order', 'DELIVERED', 'gm:ordn', '2027-01-12 09:00+00', NULL, '2027-01-12 09:00+00', '{}',
   'd5000000-0000-4000-8000-000000000005', 'S-NEW'),
  -- t-subj: the first letter has no subject; the thread's subject is the first one that names one
  ('f1000000-0000-4000-8000-0000000000f1', '11111111-1111-4111-8111-111111111111', 'c0000000-0000-4000-8000-000000000001',
   'inbound', 'email', 'no subject here', 'DELIVERED', 'gm:subj', '2027-01-13 08:00+00', NULL, '2027-01-13 08:00+00', '{}', NULL, NULL),
  ('f1000000-0000-4000-8000-0000000000f2', '11111111-1111-4111-8111-111111111111', 'c0000000-0000-4000-8000-000000000001',
   'inbound', 'email', 'x', 'DELIVERED', 'gm:subj', '2027-01-13 09:00+00', NULL, '2027-01-13 09:00+00', '{"subject":"First named"}', NULL, NULL),
  ('f1000000-0000-4000-8000-0000000000f3', '11111111-1111-4111-8111-111111111111', 'c0000000-0000-4000-8000-000000000001',
   'inbound', 'email', 'y', 'DELIVERED', 'gm:subj', '2027-01-13 10:00+00', NULL, '2027-01-13 10:00+00', '{"subject":"Later named"}', NULL, NULL);

-- t-big: 520 letters under one key, one a minute
INSERT INTO public.procurement_conversations
  (id, restaurant_id, provider_id, direction, channel, message_text, status, thread_key, received_at, created_at, email_headers)
SELECT ('ab000000-0000-4000-8000-' || lpad(i::text, 12, '0'))::uuid,
       '11111111-1111-4111-8111-111111111111', 'c0000000-0000-4000-8000-000000000001',
       'inbound', 'email', 'bulk ' || i, 'DELIVERED', 'gm:big',
       timestamptz '2027-02-01 00:00+00' + (i || ' minutes')::interval,
       timestamptz '2027-02-01 00:00+00' + (i || ' minutes')::interval, '{}'::jsonb
FROM generate_series(1, 520) AS i;

-- T10: a page holds only its own thread, never the vendor's other threads.
DO $$ DECLARE ids uuid[]; n int; BEGIN
  SELECT array_agg(id) INTO ids FROM public.mail_thread_letters('11111111-1111-4111-8111-111111111111', 'gm:other');
  PERFORM pg_temp.ok(ids = ARRAY['a3000000-0000-4000-8000-0000000000a3'::uuid], 'T10 a thread page holds that thread only');
  SELECT count(*) INTO n FROM public.mail_thread_letters('11111111-1111-4111-8111-111111111111', 'gm:shared', 'c0000000-0000-4000-8000-000000000001', true)
   WHERE id = 'a3000000-0000-4000-8000-0000000000a3';
  PERFORM pg_temp.ok(n = 0, 'T10b a named vendor still reads one thread, not all their mail');
END $$;

-- T11: the vendor of a bare key is chosen among that key's letters, not the house's first mail.
DO $$ DECLARE vs uuid[]; BEGIN
  SELECT array_agg(DISTINCT provider_id) INTO vs FROM public.mail_thread_letters('11111111-1111-4111-8111-111111111111', 'gm:own');
  PERFORM pg_temp.ok(vs = ARRAY['c0000000-0000-4000-8000-000000000002'::uuid], 'T11 the owner is found among this key''s letters');
END $$;

-- T12: two vendors at the same instant: the smaller letter id owns the key, every time.
DO $$ DECLARE vs uuid[]; BEGIN
  SELECT array_agg(DISTINCT provider_id) INTO vs FROM public.mail_thread_letters('11111111-1111-4111-8111-111111111111', 'gm:tiekey');
  PERFORM pg_temp.ok(vs = ARRAY['c0000000-0000-4000-8000-000000000001'::uuid], 'T12 a tie for the key goes to the smaller id');
END $$;

-- T13: keyset paging through a tie: each letter once, none repeated, none skipped, in both directions.
DO $$ DECLARE ids uuid[]; BEGIN
  SELECT array_agg(id ORDER BY ordinality) INTO ids FROM public.mail_thread_letters('11111111-1111-4111-8111-111111111111', 'gm:page') WITH ORDINALITY AS t;
  PERFORM pg_temp.ok(ids = ARRAY['c1000000-0000-4000-8000-0000000000c3'::uuid, 'c1000000-0000-4000-8000-0000000000c2'::uuid,
                                 'c1000000-0000-4000-8000-0000000000c1'::uuid, 'c1000000-0000-4000-8000-0000000000c0'::uuid],
                     'T13 a tie reads newest id first');
  SELECT array_agg(id ORDER BY ordinality) INTO ids FROM public.mail_thread_letters('11111111-1111-4111-8111-111111111111', 'gm:page',
    NULL, true, '2027-01-10 11:00+00', 'c1000000-0000-4000-8000-0000000000c2') WITH ORDINALITY AS t;
  PERFORM pg_temp.ok(ids = ARRAY['c1000000-0000-4000-8000-0000000000c1'::uuid, 'c1000000-0000-4000-8000-0000000000c0'::uuid],
                     'T13b after a tie letter come the smaller ids, then older time, never a bigger id');
  SELECT array_agg(id) INTO ids FROM public.mail_thread_letters('11111111-1111-4111-8111-111111111111', 'gm:page',
    NULL, true, '2027-01-10 08:00+00', 'c1000000-0000-4000-8000-0000000000c0');
  PERFORM pg_temp.ok(ids IS NULL, 'T13c the oldest letter is the end of the thread');
END $$;

-- T14: another house's order never names a thread; the letter's own snapshot does.
DO $$ DECLARE r record; BEGIN
  SELECT order_number, order_status INTO r FROM public.mail_thread_letters('11111111-1111-4111-8111-111111111111', 'gm:ordx') LIMIT 1;
  PERFORM pg_temp.ok(r.order_number = 'SNAP-X' AND r.order_status IS NULL, 'T14 a foreign house''s order is not read');
  SELECT order_number, order_status INTO r FROM public.mail_thread_letters('11111111-1111-4111-8111-111111111111', 'gm:ordh') LIMIT 1;
  PERFORM pg_temp.ok(r.order_number = 'PO-OWN' AND r.order_status = 'SENT', 'T14b this house''s order speaks live, over its snapshot');
END $$;

-- T15: the thread's order is the newest letter's that names one.
DO $$ DECLARE r record; BEGIN
  SELECT order_id, order_number INTO r FROM public.mail_thread_letters('11111111-1111-4111-8111-111111111111', 'gm:ordn') LIMIT 1;
  PERFORM pg_temp.ok(r.order_id = 'd5000000-0000-4000-8000-000000000005'::uuid AND r.order_number = 'S-NEW',
                     'T15 newest letter''s order and snapshot name the thread');
END $$;

-- T16: the subject is the first letter's that names one, skipping an earlier blank.
DO $$ DECLARE s text; BEGIN
  SELECT DISTINCT thread_subject INTO s FROM public.mail_thread_letters('11111111-1111-4111-8111-111111111111', 'gm:subj');
  PERFORM pg_temp.ok(s = 'First named', 'T16 subject is the first one named');
END $$;

-- T17: the page size: 51 by default, at most 501 whatever is asked, at least 1.
DO $$ DECLARE n int; BEGIN
  SELECT count(*) INTO n FROM public.mail_thread_letters('11111111-1111-4111-8111-111111111111', 'gm:big');
  PERFORM pg_temp.ok(n = 51, 'T17 default page is 51 letters');
  SELECT count(*) INTO n FROM public.mail_thread_letters('11111111-1111-4111-8111-111111111111', 'gm:big', NULL, true, NULL, NULL, NULL);
  PERFORM pg_temp.ok(n = 51, 'T17b a null limit is the default');
  SELECT count(*) INTO n FROM public.mail_thread_letters('11111111-1111-4111-8111-111111111111', 'gm:big', NULL, true, NULL, NULL, 100000);
  PERFORM pg_temp.ok(n = 501, 'T17c the cap is 501');
  SELECT count(*) INTO n FROM public.mail_thread_letters('11111111-1111-4111-8111-111111111111', 'gm:big', NULL, true, NULL, NULL, 0);
  PERFORM pg_temp.ok(n = 1, 'T17d a limit of 0 still returns one letter');
  SELECT count(*) INTO n FROM public.mail_thread_letters('11111111-1111-4111-8111-111111111111', 'gm:big', NULL, true, NULL, NULL, 7);
  PERFORM pg_temp.ok(n = 7, 'T17e a limit inside the range is honoured');
END $$;

rollback;
