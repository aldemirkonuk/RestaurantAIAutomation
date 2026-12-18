-- The Mail list shows the people who wrote to one of the house's addresses (r115 mail-gap g6).
-- Run: psql -v ON_ERROR_STOP=1 -f <this file>, against a database built from supabase/migrations.
-- One transaction, rolled back; synthetic rows only. pgtest.sh: PASS on [fix], FAIL on [ctl].
begin;
ALTER TABLE public.procurement_conversations DROP CONSTRAINT IF EXISTS procurement_conversations_order_id_fkey,
  DROP CONSTRAINT IF EXISTS procurement_conversations_provider_id_fkey,
  DROP CONSTRAINT IF EXISTS procurement_conversations_send_requested_by_fkey;
ALTER TABLE public.integration_oauth_connections DROP CONSTRAINT IF EXISTS integration_oauth_connections_user_id_fkey;
CREATE OR REPLACE FUNCTION pg_temp.ok(cond boolean, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF cond IS NOT TRUE THEN RAISE EXCEPTION 'FAIL %', label; END IF; RAISE NOTICE 'PASS %', label; END $$;

-- House A: orders@ (connected by two people, the second since disconnected), bar@, and its Mudavym address.
-- House B: one mailbox that has the SAME address orders@, as two sister houses may share one.
INSERT INTO public.restaurants (id, name, slug, timezone) VALUES
  ('a1000000-0000-4000-8000-0000000006aa', 'Address A', 'address-a-test', 'UTC'),
  ('a1000000-0000-4000-8000-0000000006bb', 'Address B', 'address-b-test', 'UTC');
INSERT INTO public.integration_oauth_connections (id, user_id, restaurant_id, provider, integration_id, account_email, revoked_at) VALUES
  ('b1000000-0000-4000-8000-0000000006a1', gen_random_uuid(), 'a1000000-0000-4000-8000-0000000006aa', 'google', 'gmail_read', 'Orders@House.example', NULL),
  ('b1000000-0000-4000-8000-0000000006a2', gen_random_uuid(), 'a1000000-0000-4000-8000-0000000006aa', 'google', 'gmail_read', 'orders@house.example', now()),
  ('b1000000-0000-4000-8000-0000000006a3', gen_random_uuid(), 'a1000000-0000-4000-8000-0000000006aa', 'google', 'gmail_read', 'bar@house.example', NULL),
  ('b1000000-0000-4000-8000-0000000006a4', gen_random_uuid(), 'a1000000-0000-4000-8000-0000000006aa', 'google', 'gmail_read', 'quiet@house.example', NULL),
  ('b1000000-0000-4000-8000-0000000006b1', gen_random_uuid(), 'a1000000-0000-4000-8000-0000000006bb', 'google', 'gmail_read', 'orders@house.example', NULL);
INSERT INTO public.restaurant_inbound_addresses (restaurant_id, address, token) VALUES
  ('a1000000-0000-4000-8000-0000000006aa', 'house-a6@in.mudavym.example', 'a6-address-test');
INSERT INTO public.providers (id, name, primary_contact, restaurant_id)
SELECT ('a2000000-0000-4000-8000-0000000006' || lpad(v::text, 2, '0'))::uuid, 'Address vendor ' || v, '{}'::jsonb,
       CASE WHEN v = 20 THEN 'a1000000-0000-4000-8000-0000000006bb' ELSE 'a1000000-0000-4000-8000-0000000006aa' END::uuid
FROM generate_series(1, 20) v;

CREATE FUNCTION pg_temp.letter(v int, hours int, dir text, grant_id text, tos text[], gmail text, extra jsonb DEFAULT '{}', mid text DEFAULT NULL, chan text DEFAULT 'email')
RETURNS void LANGUAGE sql AS $$
INSERT INTO public.procurement_conversations (id, restaurant_id, provider_id, kind, from_address, direction, channel, message_text, status,
  thread_key, received_at, sent_at, created_at, email_headers, mirrored_by_grant_id, to_addresses, message_id)
VALUES (gen_random_uuid(), CASE WHEN v = 20 THEN 'a1000000-0000-4000-8000-0000000006bb' ELSE 'a1000000-0000-4000-8000-0000000006aa' END::uuid,
  ('a2000000-0000-4000-8000-0000000006' || lpad(v::text, 2, '0'))::uuid, 'vendor', 'v' || v || '@v.example', dir, chan, 'Letter', CASE WHEN dir = 'inbound' THEN 'DELIVERED' ELSE 'SENT' END,
  'gm:addr' || v || ':' || COALESCE(right(grant_id, 2), 'none'), CASE WHEN dir = 'inbound' THEN now() - make_interval(hours => hours) END,
  CASE WHEN dir = 'outbound' THEN now() - make_interval(hours => hours) END, now() - make_interval(hours => hours),
  jsonb_build_object('gmail_thread_id', gmail) || extra, ('b1000000-0000-4000-8000-0000000006' || grant_id)::uuid, tos, mid); $$;
SELECT pg_temp.letter(1, 1, 'inbound', 'a1', '{orders@house.example}', 'g1');
SELECT pg_temp.letter(2, 2, 'inbound', 'a2', '{someone-else@alias.example}', 'g2');            -- the other grant of orders@, by an alias
SELECT pg_temp.letter(3, 3, 'inbound', 'a3', '{house-a6@in.mudavym.example,orders@house.example}', 'g3'); -- came to bar@; the others are To only
SELECT pg_temp.letter(4, 4, 'inbound', NULL, '{}', '');                                          -- the webhook's door: no To, no Gmail thread
SELECT pg_temp.letter(5, 5, 'inbound', NULL, '{house-a6@in.mudavym.example}', '');
SELECT pg_temp.letter(6, 6, 'inbound', NULL, '{}', 'g6');                                        -- the shared mailbox: names no address of this house
SELECT pg_temp.letter(7, 7, 'inbound', 'a1', '{}', 'g7', '{}', 'same@x');                        -- one letter, two mailboxes
SELECT pg_temp.letter(7, 7, 'inbound', 'a3', '{}', 'g7b', '{}', 'same@x');
SELECT pg_temp.letter(8, 8, 'inbound', 'a1', '{}', 'g8', '{"transport":{"autoReplied":true}}');  -- only a machine wrote to orders@
SELECT pg_temp.letter(8, 9, 'inbound', 'a3', '{}', 'g8b');
SELECT pg_temp.letter(9, 10, 'outbound', 'a1', '{}', 'g9');                                      -- the house wrote; no one wrote to it
SELECT pg_temp.letter(10, 11, 'inbound', NULL, '{}', '', '{}', NULL, 'whatsapp');                -- not email
SELECT pg_temp.letter(20, 1, 'inbound', 'b1', '{}', 'g20');

CREATE FUNCTION pg_temp.vendors(addr text, withhold boolean DEFAULT false, house text DEFAULT 'aa', after_at timestamptz DEFAULT NULL, after_key text DEFAULT NULL, lim int DEFAULT 50)
RETURNS text LANGUAGE sql AS $$
SELECT COALESCE(string_agg(ltrim(right(v.name, 2)), ',' ORDER BY v.last_at DESC, v.key), '') FROM public.list_mail_vendors(p_restaurant_id => ('a1000000-0000-4000-8000-0000000006' || house)::uuid,
  p_withhold_house_letters => withhold, p_house_address => addr, p_after_at => after_at, p_after_key => after_key, p_limit => lim) v $$;
SELECT pg_temp.ok(pg_temp.vendors(NULL) = '1,2,3,4,5,6,7,8,9,10', 'no-address-lists-everyone: ' || pg_temp.vendors(NULL));
SELECT pg_temp.ok(pg_temp.vendors('orders@house.example') = '1,2,7', 'both-grants-of-one-address-and-never-the-to-line: ' || pg_temp.vendors('orders@house.example'));
SELECT pg_temp.ok(pg_temp.vendors(' ORDERS@house.example ') = '1,2,7', 'the-address-is-read-without-case-or-spaces');
SELECT pg_temp.ok(pg_temp.vendors('bar@house.example') = '3,7,8', 'a-letter-delivered-twice-is-under-both: ' || pg_temp.vendors('bar@house.example'));
SELECT pg_temp.ok(pg_temp.vendors('house-a6@in.mudavym.example') = '4,5', 'the-mudavym-address: ' || pg_temp.vendors('house-a6@in.mudavym.example'));
SELECT pg_temp.ok(pg_temp.vendors('nobody@house.example') = '', 'an-unknown-address-lists-no-one');
SELECT pg_temp.ok(pg_temp.vendors('orders@house.example', false, 'bb') = '20', 'a-shared-address-stays-inside-its-house');
SELECT pg_temp.ok(pg_temp.vendors('bar@house.example', false, 'bb') = '', 'another-houses-address-lists-no-one');
SELECT pg_temp.ok(pg_temp.vendors('orders@house.example', true) = pg_temp.vendors(NULL, true) AND pg_temp.vendors(NULL, true) <> '', 'a-withheld-caller-has-no-address-filter');

-- Paging: two a page, the filter inside the page. The second page is the third of them, not an empty one.
SELECT pg_temp.ok(pg_temp.vendors('orders@house.example', lim => 2) = '1,2', 'a-page-is-a-full-page-of-the-filter');
SELECT pg_temp.ok((SELECT pg_temp.vendors('orders@house.example', after_at => v.last_at, after_key => v.key, lim => 2) = '7'
  FROM public.list_mail_vendors(p_restaurant_id => 'a1000000-0000-4000-8000-0000000006aa', p_withhold_house_letters => false) v WHERE v.name = 'Address vendor 2'), 'the-next-page-is-the-next-of-the-filter');

-- The house's addresses that have received a letter, newest first; a mailbox nothing came to is not one.
SELECT pg_temp.ok((SELECT string_agg(address, ',' ORDER BY last_at DESC) = 'orders@house.example,bar@house.example,house-a6@in.mudavym.example'
  FROM public.mail_house_addresses('a1000000-0000-4000-8000-0000000006aa')), 'the-addresses-of-the-house');
SELECT pg_temp.ok((SELECT string_agg(address, ',') = 'orders@house.example' FROM public.mail_house_addresses('a1000000-0000-4000-8000-0000000006bb')), 'the-other-house-has-its-own');
rollback;
