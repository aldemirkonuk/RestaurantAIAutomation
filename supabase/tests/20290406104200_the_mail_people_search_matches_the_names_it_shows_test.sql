-- The Mail people search matches the names the list shows (r104 mail fixer, finding 6 on #2043).
-- Run: psql -v ON_ERROR_STOP=1 -f <this file>, against a database built from supabase/migrations.
-- One transaction, rolled back; synthetic rows only.
begin;
ALTER TABLE public.procurement_conversations DROP CONSTRAINT IF EXISTS procurement_conversations_order_id_fkey,
  DROP CONSTRAINT IF EXISTS procurement_conversations_provider_id_fkey,
  DROP CONSTRAINT IF EXISTS procurement_conversations_restaurant_id_fkey,
  DROP CONSTRAINT IF EXISTS procurement_conversations_send_requested_by_fkey;
ALTER TABLE public.users DISABLE TRIGGER USER;
ALTER TABLE public.users DROP CONSTRAINT IF EXISTS users_restaurant_id_fkey;
CREATE OR REPLACE FUNCTION pg_temp.ok(cond boolean, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF cond IS NOT TRUE THEN RAISE EXCEPTION 'FAIL %', label; END IF; RAISE NOTICE 'PASS %', label; END $$;

INSERT INTO public.restaurants (id, name, slug, timezone) VALUES
  ('a1000000-0000-4000-8000-000000000003', 'Names H', 'names-h-test', 'UTC');
INSERT INTO public.procurement_conversations
  (id, restaurant_id, provider_id, kind, from_address, direction, channel, message_text, status, thread_key, received_at, sent_at, created_at, email_headers) VALUES
  ('a6000000-0000-4000-8000-0000000000e1', 'a1000000-0000-4000-8000-000000000003', NULL, 'guest', 'j@x.example', 'inbound', 'email', 'Table?', 'DELIVERED', 'gm:j', now(), NULL, now(), '{"from": "Jane Roe <j@x.example>"}'),
  ('a6000000-0000-4000-8000-0000000000e2', 'a1000000-0000-4000-8000-000000000003', NULL, 'team', 'sam@h.example', 'inbound', 'email', 'Shift?', 'DELIVERED', 'gm:s', now(), NULL, now(), '{}');
INSERT INTO public.users (user_id, email, name, role, restaurant_id) VALUES
  ('a7000000-0000-4000-8000-000000000001', 'Sam@H.Example', 'Sam Staff', 'staff', 'a1000000-0000-4000-8000-000000000003');

SELECT pg_temp.ok((SELECT count(*) FROM public.list_mail_people('a1000000-0000-4000-8000-000000000003', false, false, NULL, NULL, 50, 'Jane Roe', NULL, false)) = 1, 'a-guest-is-found-by-the-name-shown');
SELECT pg_temp.ok((SELECT count(*) FROM public.list_mail_people('a1000000-0000-4000-8000-000000000003', false, false, NULL, NULL, 50, 'sam staff', NULL, false)) = 1, 'a-team-member-is-found-by-the-roster-name');
SELECT pg_temp.ok((SELECT count(*) FROM public.list_mail_people('a1000000-0000-4000-8000-000000000003', false, false, NULL, NULL, 50, 'nobody here', NULL, false)) = 0, 'a-name-nobody-has-finds-nobody');
SELECT pg_temp.ok((SELECT count(*) FROM public.list_mail_people('a1000000-0000-4000-8000-000000000003', false, false, NULL, NULL, 50, 'x.example', NULL, false)) = 1, 'the-address-still-finds-them');
-- This body is the last word on list_mail_people, so it keeps the rules the bodies before it set (a later
-- CREATE OR REPLACE that forgets one undoes it silently). #2494 (20290406103900): a reply the house has not
-- sent is not the person's last word. #2457 (20290406104100): a letter that did not arrive is not "No answer yet".
INSERT INTO public.restaurants (id, name, slug, timezone) VALUES
  ('a1000000-0000-4000-8000-000000000004', 'Names I', 'names-i-test', 'UTC');
INSERT INTO public.procurement_conversations
  (id, restaurant_id, provider_id, kind, from_address, direction, channel, message_text, status, thread_key, received_at, sent_at, created_at, email_headers) VALUES
  ('a6000000-0000-4000-8000-0000000000f1', 'a1000000-0000-4000-8000-000000000004', NULL, 'guest', 'jane@x.example', 'inbound', 'email', 'Table for four?', 'DELIVERED', 'gm:jane', now() - interval '3 seconds', NULL, now() - interval '3 seconds', '{}'),
  ('a6000000-0000-4000-8000-0000000000f2', 'a1000000-0000-4000-8000-000000000004', NULL, 'guest', 'jane@x.example', 'outbound', 'email', 'Yes, Friday at eight.', 'HOUSE_CANCELLED', 'gm:jane', NULL, NULL, now() - interval '2 seconds', '{}'),
  ('a6000000-0000-4000-8000-0000000000f3', 'a1000000-0000-4000-8000-000000000004', NULL, 'guest', 'delivered@x.example', 'outbound', 'email', 'Your table is held.', 'SENT', 'gm:dl', NULL, now() - interval '80 hours', now() - interval '80 hours', '{}'),
  ('a6000000-0000-4000-8000-0000000000f4', 'a1000000-0000-4000-8000-000000000004', NULL, 'guest', 'bounced@x.example', 'outbound', 'email', 'Your table is held.', 'SENT', 'gm:bn', NULL, now() - interval '80 hours', now() - interval '80 hours',
   '{"delivery":{"state":"did_not_arrive","at":"2026-11-27T11:02:00.000Z","recipient":"bounced@x.example","status":"5.1.1","said":null}}');
SELECT pg_temp.ok((SELECT last_direction = 'inbound' AND last_line LIKE 'Table for four%' FROM public.list_mail_people('a1000000-0000-4000-8000-000000000004', false, false, NULL, NULL, 50, NULL, 'guest', false) WHERE name = 'jane@x.example'), 'people-last-line-is-the-letter-sent-or-received');
CREATE TEMP TABLE aw AS SELECT * FROM public.list_mail_people('a1000000-0000-4000-8000-000000000004', false, false, NULL, NULL, 50, NULL, NULL, true);
SELECT pg_temp.ok(EXISTS (SELECT 1 FROM aw WHERE key = 'guest:delivered@x.example' AND awaiting_since IS NOT NULL), 'a-delivered-letter-still-awaits-an-answer');
SELECT pg_temp.ok(NOT EXISTS (SELECT 1 FROM aw WHERE key = 'guest:bounced@x.example'), 'a-letter-that-did-not-arrive-is-not-no-answer-yet');
rollback;
