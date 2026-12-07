-- The Mail people list reads a search hit's words only when there is a search (r113 mail-r113-4).
-- Run: psql -v ON_ERROR_STOP=1 -f <this file>, against a database built from supabase/migrations.
-- One transaction, rolled back; synthetic rows only. pgtest.sh: PASS on [fix], FAIL on [ctl] (the
-- calls case: before the fix the per-vendor read ran once per row of the page with no search).
-- Output identity was proven outside this file: md5 over row_to_json for 128 combinations of p_kind
-- x waiting x awaiting x withhold x query on a 12,240-letter house, before and after (PR body).
begin;
SET LOCAL track_functions = 'all';
ALTER TABLE public.procurement_conversations DROP CONSTRAINT IF EXISTS procurement_conversations_order_id_fkey,
  DROP CONSTRAINT IF EXISTS procurement_conversations_provider_id_fkey,
  DROP CONSTRAINT IF EXISTS procurement_conversations_restaurant_id_fkey,
  DROP CONSTRAINT IF EXISTS procurement_conversations_send_requested_by_fkey;
CREATE OR REPLACE FUNCTION pg_temp.ok(cond boolean, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF cond IS NOT TRUE THEN RAISE EXCEPTION 'FAIL %', label; END IF; RAISE NOTICE 'PASS %', label; END $$;
CREATE OR REPLACE FUNCTION pg_temp.reads(house uuid, q text) RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE f regprocedure := 'public.mail_letter_rows(uuid,boolean,uuid)'::regprocedure; b bigint;
BEGIN b := coalesce(pg_stat_get_xact_function_calls(f), 0);
  PERFORM count(*) FROM public.list_mail_people(house, false, false, NULL, NULL, 50, q, NULL, false);
  RETURN coalesce(pg_stat_get_xact_function_calls(f), 0) - b; END $$;

-- House one: one vendor. House six: six vendors and a guest. Same words everywhere.
INSERT INTO public.restaurants (id, name, slug, timezone) VALUES
  ('a1000000-0000-4000-8000-0000000003a1', 'Hit one', 'hit-one-test', 'UTC'),
  ('a1000000-0000-4000-8000-0000000003a6', 'Hit six', 'hit-six-test', 'UTC');
INSERT INTO public.providers (id, name, primary_contact, restaurant_id)
SELECT ('a2000000-0000-4000-8000-0000000003' || lpad(v::text, 2, '0'))::uuid, 'Hit vendor ' || v, '{}'::jsonb,
       CASE WHEN v = 0 THEN 'a1000000-0000-4000-8000-0000000003a1' ELSE 'a1000000-0000-4000-8000-0000000003a6' END::uuid
FROM generate_series(0, 6) v;
INSERT INTO public.procurement_conversations
  (id, restaurant_id, provider_id, kind, from_address, direction, channel, message_text, status, thread_key, received_at, sent_at, created_at, email_headers)
SELECT gen_random_uuid(),
       CASE WHEN v = 0 THEN 'a1000000-0000-4000-8000-0000000003a1' ELSE 'a1000000-0000-4000-8000-0000000003a6' END::uuid,
       ('a2000000-0000-4000-8000-0000000003' || lpad(v::text, 2, '0'))::uuid, 'vendor', 'v' || v || '@v.example',
       d, 'email', CASE WHEN d = 'inbound' THEN 'Prices for the lamb, vendor ' || v ELSE 'Thanks, noted.' END,
       CASE WHEN d = 'inbound' THEN 'DELIVERED' ELSE 'SENT' END, 'gm:hit' || v,
       CASE WHEN d = 'inbound' THEN now() - (v || ' hours')::interval END,
       CASE WHEN d = 'outbound' THEN now() - (v || ' hours')::interval - interval '1 minute' END,
       now() - (v || ' hours')::interval - CASE WHEN d = 'outbound' THEN interval '1 minute' ELSE interval '0' END, '{}'
FROM generate_series(0, 6) v, unnest(ARRAY['inbound', 'outbound']) d;
INSERT INTO public.procurement_conversations
  (id, restaurant_id, provider_id, kind, from_address, direction, channel, message_text, status, thread_key, received_at, sent_at, created_at, email_headers) VALUES
  (gen_random_uuid(), 'a1000000-0000-4000-8000-0000000003a6', NULL, 'guest', 'g@x.example', 'inbound', 'email',
   'Is the lamb on tonight?', 'DELIVERED', 'gm:hitg', now() - interval '30 minutes', NULL, now() - interval '30 minutes', '{}');

-- With no search, the per-vendor read is not asked for each row: a page of six vendors reads it no
-- more often than a page of one. (Before r113 it ran once per row: six more.)
SELECT pg_temp.ok(pg_temp.reads('a1000000-0000-4000-8000-0000000003a6', NULL)
                  = pg_temp.reads('a1000000-0000-4000-8000-0000000003a1', NULL), 'no-search-reads-do-not-grow-with-the-page');
-- With a search, each vendor on the page is read for its words, as before.
SELECT pg_temp.ok(pg_temp.reads('a1000000-0000-4000-8000-0000000003a6', 'lamb')
                  - pg_temp.reads('a1000000-0000-4000-8000-0000000003a6', NULL) >= 6, 'a-search-still-reads-each-vendor');

CREATE TEMP TABLE none_ AS SELECT * FROM public.list_mail_people('a1000000-0000-4000-8000-0000000003a6', false, false, NULL, NULL, 50, NULL, NULL, false);
CREATE TEMP TABLE hit_ AS SELECT * FROM public.list_mail_people('a1000000-0000-4000-8000-0000000003a6', false, false, NULL, NULL, 50, 'lamb', NULL, false);
CREATE TEMP TABLE staff_ AS SELECT * FROM public.list_mail_people('a1000000-0000-4000-8000-0000000003a6', true, false, NULL, NULL, 50, 'noted', NULL, false);
SELECT pg_temp.ok((SELECT count(*) = 7 AND bool_and(hit_line IS NULL) FROM none_), 'no-search-no-hit-line');
SELECT pg_temp.ok((SELECT count(*) = 7 AND bool_and(hit_line ILIKE '%lamb%') FROM hit_), 'every-person-found-shows-the-words-that-matched');
SELECT pg_temp.ok((SELECT hit_line ILIKE '%lamb, vendor 3%' FROM hit_ WHERE provider_id = 'a2000000-0000-4000-8000-000000000303'), 'a-vendor-is-quoted-its-own-letter');
SELECT pg_temp.ok((SELECT hit_line ILIKE '%lamb on tonight%' FROM hit_ WHERE key = 'guest:g@x.example'), 'a-guest-is-quoted-their-own-letter');
-- A caller whose house letters are withheld is never quoted the house's own words.
SELECT pg_temp.ok(NOT EXISTS (SELECT 1 FROM staff_ WHERE hit_line IS NOT NULL), 'withheld-callers-are-not-quoted-the-house');
rollback;
