-- The Mail people list reads a search hit's words only when there is a search (r113 mail-r113-4).
-- Run: psql -v ON_ERROR_STOP=1 -f <this file>, against a database built from supabase/migrations.
-- One transaction, rolled back; synthetic rows only. pgtest.sh: PASS on [fix], FAIL on [ctl] (the two
-- shape cases); the hit-line cases pin kept behaviour and pass on both.
-- Output identity was proven outside this file: md5 over row_to_json for 128 combinations of p_kind
-- x waiting x awaiting x withhold x query on a 12,240-letter house, before and after (PR body).
begin;
ALTER TABLE public.procurement_conversations DROP CONSTRAINT IF EXISTS procurement_conversations_order_id_fkey,
  DROP CONSTRAINT IF EXISTS procurement_conversations_provider_id_fkey,
  DROP CONSTRAINT IF EXISTS procurement_conversations_restaurant_id_fkey,
  DROP CONSTRAINT IF EXISTS procurement_conversations_send_requested_by_fkey;
CREATE OR REPLACE FUNCTION pg_temp.ok(cond boolean, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF cond IS NOT TRUE THEN RAISE EXCEPTION 'FAIL %', label; END IF; RAISE NOTICE 'PASS %', label; END $$;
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

-- The function never JIT-compiles: at 12K letters JIT was 1.3-2.5 s of a 1.8-4.0 s call (migration header).
SELECT pg_temp.ok((SELECT 'jit=off' = ANY (proconfig) FROM pg_proc WHERE oid = 'public.list_mail_people(uuid,boolean,boolean,timestamptz,text,integer,text,text,boolean,uuid,text)'::regprocedure),
                  'the-people-list-never-jit-compiles');
-- The hit line is not a per-row lateral read any more: the body asks for it under CASE.
SELECT pg_temp.ok((SELECT prosrc ~ 'CASE WHEN q\.pat IS NULL THEN NULL::text ELSE \(' AND prosrc !~ 'LEFT JOIN LATERAL'
                   FROM pg_proc WHERE oid = 'public.list_mail_people(uuid,boolean,boolean,timestamptz,text,integer,text,text,boolean,uuid,text)'::regprocedure), 'the-hit-line-is-asked-only-under-a-search');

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
