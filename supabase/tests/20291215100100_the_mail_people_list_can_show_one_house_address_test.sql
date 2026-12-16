-- The whole Mail people list, every kind, shows the people who wrote to one of the house's addresses
-- (r115 mail-gap g6). Vendors and the road rules: 20291215100000's test.
-- Run: psql -v ON_ERROR_STOP=1 -f <this file>, against a database built from supabase/migrations.
-- One transaction, rolled back; synthetic rows only. pgtest.sh: PASS on [fix], FAIL on [ctl].
begin;
ALTER TABLE public.procurement_conversations DROP CONSTRAINT IF EXISTS procurement_conversations_provider_id_fkey;
ALTER TABLE public.integration_oauth_connections DROP CONSTRAINT IF EXISTS integration_oauth_connections_user_id_fkey;
CREATE OR REPLACE FUNCTION pg_temp.ok(cond boolean, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF cond IS NOT TRUE THEN RAISE EXCEPTION 'FAIL %', label; END IF; RAISE NOTICE 'PASS %', label; END $$;
INSERT INTO public.restaurants (id, name, slug, timezone) VALUES
  ('a1000000-0000-4000-8000-0000000007aa', 'People A', 'people-a-test', 'UTC'), ('a1000000-0000-4000-8000-0000000007bb', 'People B', 'people-b-test', 'UTC');
INSERT INTO public.integration_oauth_connections (id, user_id, restaurant_id, provider, integration_id, account_email) VALUES
  ('b1000000-0000-4000-8000-0000000007a1', gen_random_uuid(), 'a1000000-0000-4000-8000-0000000007aa', 'google', 'gmail_read', 'orders@house.example'),
  ('b1000000-0000-4000-8000-0000000007a3', gen_random_uuid(), 'a1000000-0000-4000-8000-0000000007aa', 'google', 'gmail_read', 'bar@house.example'),
  ('b1000000-0000-4000-8000-0000000007b1', gen_random_uuid(), 'a1000000-0000-4000-8000-0000000007bb', 'google', 'gmail_read', 'orders@house.example');
INSERT INTO public.providers (id, name, primary_contact, restaurant_id) VALUES
  ('a2000000-0000-4000-8000-000000000701', 'Vendor one', '{}', 'a1000000-0000-4000-8000-0000000007aa');
INSERT INTO public.procurement_conversations (id, restaurant_id, provider_id, kind, from_address, direction, channel, message_text, status, thread_key, received_at, created_at, email_headers, mirrored_by_grant_id, message_id)
SELECT gen_random_uuid(), ('a1000000-0000-4000-8000-0000000007' || h)::uuid, CASE WHEN k = 'vendor' THEN 'a2000000-0000-4000-8000-000000000701'::uuid END, k, a, 'inbound', 'email',
       'Letter', 'DELIVERED', 'gm:people' || n, now() - make_interval(hours => n), now() - make_interval(hours => n), x::jsonb, ('b1000000-0000-4000-8000-0000000007' || g)::uuid, m
FROM (VALUES (1, 'aa', 'guest', 'g1@x.example', 'a1', '{}', NULL),
             (2, 'aa', 'vendor', 'v@v.example', 'a1', '{}', NULL),
             (3, 'aa', 'team', 't@x.example', 'a3', '{}', NULL),
             (4, 'aa', 'guest', 'g4@x.example', 'a3', '{}', 'both@x'),
             (5, 'aa', 'guest', 'g4@x.example', 'a1', '{}', 'both@x'),
             (6, 'aa', 'guest', 'g6@x.example', 'a1', '{"transport":{"autoSubmitted":true}}', NULL),
             (7, 'aa', 'guest', 'g6@x.example', 'a3', '{}', NULL),
             (8, 'aa', 'team', 't8@x.example', 'a1', '{}', NULL),
             (1, 'bb', 'guest', 'b@x.example', 'b1', '{}', NULL)) v(n, h, k, a, g, x, m);
CREATE FUNCTION pg_temp.people(addr text, withhold boolean DEFAULT false, k text DEFAULT NULL, lim int DEFAULT 50, after_key text DEFAULT NULL, q text DEFAULT NULL) RETURNS text LANGUAGE sql AS $$
SELECT COALESCE(string_agg(split_part(p.name, '@', 1), ',' ORDER BY p.last_at DESC, p.key), '') FROM public.list_mail_people(p_restaurant_id => 'a1000000-0000-4000-8000-0000000007aa', p_withhold_house_letters => withhold,
  p_house_address => addr, p_kind => k, p_limit => lim, p_query => q, p_after_key => after_key,
  p_after_at => (SELECT l.last_at FROM public.list_mail_people(p_restaurant_id => 'a1000000-0000-4000-8000-0000000007aa', p_withhold_house_letters => false) l WHERE l.key = after_key)) p $$;
SELECT pg_temp.ok(pg_temp.people(NULL) = 'g1,Vendor one,t,g4,g6,t8', 'no-address-lists-everyone: ' || pg_temp.people(NULL));
SELECT pg_temp.ok(pg_temp.people('Orders@house.example') = 'g1,Vendor one,g4,t8', 'every-kind-that-wrote-to-it: ' || pg_temp.people('Orders@house.example'));
SELECT pg_temp.ok(pg_temp.people('bar@house.example') = 't,g4,g6', 'a-letter-delivered-twice-is-under-both: ' || pg_temp.people('bar@house.example'));
SELECT pg_temp.ok(pg_temp.people('orders@house.example', k => 'team') = 't8', 'with-a-kind');
SELECT pg_temp.ok(pg_temp.people('orders@house.example', q => 'x.example') = 'g1,g4,t8', 'with-a-search');
SELECT pg_temp.ok(pg_temp.people('orders@house.example', lim => 2) = 'g1,Vendor one', 'a-page-is-a-full-page-of-the-filter');
SELECT pg_temp.ok(pg_temp.people('orders@house.example', lim => 2, after_key => 'vendor:a2000000-0000-4000-8000-000000000701') = 'g4,t8', 'the-next-page-is-the-next-of-the-filter');
-- The guest page's own LIMIT: two guests and a team person wrote to bar@, the first in the house's order did not.
SELECT pg_temp.ok(pg_temp.people('bar@house.example', lim => 1) = 't', 'the-filter-is-before-the-limit');
SELECT pg_temp.ok(pg_temp.people('orders@house.example', withhold => true) = 'Vendor one' AND pg_temp.people('bar@house.example', withhold => true) = 'Vendor one', 'a-withheld-caller-has-no-address-filter');

-- Another house's rows never reach this list: its grant on a letter of ours, its address on a To line
-- of ours, and its own letter that names our address. A retired address is not where a letter with no
-- recorded To came to.
INSERT INTO public.restaurant_inbound_addresses (restaurant_id, address, token, is_active) VALUES
  ('a1000000-0000-4000-8000-0000000007aa', 'a7@in.example', 'a7-people', true), ('a1000000-0000-4000-8000-0000000007aa', 'old-a7@in.example', 'old-a7-people', false),
  ('a1000000-0000-4000-8000-0000000007bb', 'b7@in.example', 'b7-people', true);
INSERT INTO public.integration_oauth_connections (id, user_id, restaurant_id, provider, integration_id, account_email) VALUES
  ('b1000000-0000-4000-8000-0000000007b2', gen_random_uuid(), 'a1000000-0000-4000-8000-0000000007bb', 'google', 'gmail_read', 'sister@house.example');
INSERT INTO public.procurement_conversations (id, restaurant_id, kind, from_address, direction, channel, message_text, status, thread_key, received_at, created_at, email_headers, mirrored_by_grant_id, to_addresses)
SELECT gen_random_uuid(), ('a1000000-0000-4000-8000-0000000007' || h)::uuid, 'guest', a, 'inbound', 'email', 'Letter', 'DELIVERED', 'gm:other' || a, now() - interval '9 hours', now(), '{"gmail_thread_id":""}',
       ('b1000000-0000-4000-8000-0000000007' || g)::uuid, t::text[]
FROM (VALUES ('aa', 'g9@x.example', 'b2', '{}'), ('aa', 'g10@x.example', NULL, '{b7@in.example,a7@in.example}'), ('aa', 'g11@x.example', NULL, '{}'),
             ('bb', 't8@x.example', NULL, '{a7@in.example}')) v(h, a, g, t);
UPDATE public.procurement_conversations SET kind = 'team' WHERE from_address = 't8@x.example' AND restaurant_id = 'a1000000-0000-4000-8000-0000000007bb';
SELECT pg_temp.ok((SELECT string_agg(a.address, ',' ORDER BY a.address) = 'a7@in.example,bar@house.example,orders@house.example' FROM public.mail_house_addresses('a1000000-0000-4000-8000-0000000007aa') a), 'only-this-houses-own-addresses');
SELECT pg_temp.ok(pg_temp.people('a7@in.example') = 'g10,g11', 'only-this-houses-own-letters: ' || pg_temp.people('a7@in.example'));
SELECT pg_temp.ok(pg_temp.people('sister@house.example') = '', 'another-houses-grant-is-not-an-address-of-this-one');

SELECT pg_temp.ok(NOT has_function_privilege('authenticated', p.oid, 'EXECUTE') AND NOT has_function_privilege('anon', p.oid, 'EXECUTE') AND has_function_privilege('service_role', p.oid, 'EXECUTE'), 'service-role-only: ' || p.proname)
FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('list_mail_people', 'list_mail_vendors', 'mail_people_by_house_address', 'mail_house_addresses');
SELECT pg_temp.ok((SELECT count(*) = 4 FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('list_mail_people', 'list_mail_vendors', 'mail_people_by_house_address', 'mail_house_addresses')), 'one-function-per-name');
rollback;
