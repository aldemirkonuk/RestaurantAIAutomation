-- A search lands on the words it found (r114 mail-gap g1): mail_thread_hit_keys.
-- Run: psql -v ON_ERROR_STOP=1 -f <this file>, against a database built from supabase/migrations.
-- One transaction, rolled back; synthetic rows only.
begin;
ALTER TABLE public.procurement_conversations DROP CONSTRAINT IF EXISTS procurement_conversations_order_id_fkey,
  DROP CONSTRAINT IF EXISTS procurement_conversations_provider_id_fkey,
  DROP CONSTRAINT IF EXISTS procurement_conversations_restaurant_id_fkey,
  DROP CONSTRAINT IF EXISTS procurement_conversations_send_requested_by_fkey;
CREATE OR REPLACE FUNCTION pg_temp.ok(cond boolean, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF cond IS NOT TRUE THEN RAISE EXCEPTION 'FAIL %', label; END IF; RAISE NOTICE 'PASS %', label; END $$;
CREATE OR REPLACE FUNCTION pg_temp.letter(p_house uuid, p_pid uuid, p_kind text, p_addr text, p_thread text, p_dir text, p_status text, p_ago interval, p_text text, p_headers jsonb DEFAULT '{}'::jsonb)
RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.procurement_conversations
    (id, restaurant_id, provider_id, kind, from_address, direction, channel, message_text, status, thread_key,
     sent_at, received_at, created_at, email_headers)
  VALUES (gen_random_uuid(), p_house, p_pid, p_kind, p_addr, p_dir, 'email', p_text, p_status, p_thread,
          CASE WHEN p_dir = 'outbound' AND p_status IN ('SENT', 'AUTO_SENT') THEN now() - p_ago END,
          CASE WHEN p_dir = 'inbound' THEN now() - p_ago END, now() - p_ago, p_headers) $$;
CREATE OR REPLACE FUNCTION pg_temp.hits(p_withhold boolean, p_pid uuid, p_kind text, p_addr text, p_q text, p_house uuid DEFAULT '7e000000-0000-4000-8000-000000000001')
RETURNS jsonb LANGUAGE sql AS $$ SELECT public.mail_thread_hit_keys(p_house, p_withhold, p_pid, p_kind, p_addr, p_q) $$;

-- Vendor V (house A): t1 vendor letter holds it; t2 the house's SENT letter holds it; t3 a HOUSE_DRAFT holds it;
-- t4 an auto-reply holds it; t5 no letter holds it; t6 holds it in Turkish form.
SELECT pg_temp.letter('7e000000-0000-4000-8000-000000000001', '7f000000-0000-4000-8000-000000000001', 'vendor', 'v@v.example', 'gm:t1', 'inbound', 'RECEIVED', interval '5 days', 'The tahini pallet arrives Friday.');
SELECT pg_temp.letter('7e000000-0000-4000-8000-000000000001', '7f000000-0000-4000-8000-000000000001', 'vendor', 'v@v.example', 'gm:t1', 'inbound', 'RECEIVED', interval '4 days', 'Thanks.');
SELECT pg_temp.letter('7e000000-0000-4000-8000-000000000001', '7f000000-0000-4000-8000-000000000001', 'vendor', 'v@v.example', 'gm:t2', 'inbound', 'RECEIVED', interval '5 days', 'Ok.');
SELECT pg_temp.letter('7e000000-0000-4000-8000-000000000001', '7f000000-0000-4000-8000-000000000001', 'vendor', 'v@v.example', 'gm:t2', 'outbound', 'SENT', interval '4 days', 'Please send tahini Monday.');
SELECT pg_temp.letter('7e000000-0000-4000-8000-000000000001', '7f000000-0000-4000-8000-000000000001', 'vendor', 'v@v.example', 'gm:t3', 'inbound', 'RECEIVED', interval '5 days', 'Ok.');
SELECT pg_temp.letter('7e000000-0000-4000-8000-000000000001', '7f000000-0000-4000-8000-000000000001', 'vendor', 'v@v.example', 'gm:t3', 'outbound', 'HOUSE_DRAFT', interval '1 day', 'A draft about tahini.');
SELECT pg_temp.letter('7e000000-0000-4000-8000-000000000001', '7f000000-0000-4000-8000-000000000001', 'vendor', 'v@v.example', 'gm:t4', 'inbound', 'RECEIVED', interval '2 days', 'Out of office, tahini waits.', '{"transport":{"autoSubmitted":"true","autoReplied":"true"}}'::jsonb);
SELECT pg_temp.letter('7e000000-0000-4000-8000-000000000001', '7f000000-0000-4000-8000-000000000001', 'vendor', 'v@v.example', 'gm:t5', 'inbound', 'RECEIVED', interval '2 days', 'Nothing here.');
SELECT pg_temp.letter('7e000000-0000-4000-8000-000000000001', '7f000000-0000-4000-8000-000000000001', 'vendor', 'v@v.example', 'gm:t6', 'inbound', 'RECEIVED', interval '2 days', 'Şükrü gönderdi.');
-- House B: the same vendor, a thread holding the word.
SELECT pg_temp.letter('7e000000-0000-4000-8000-000000000002', '7f000000-0000-4000-8000-000000000001', 'vendor', 'v@v.example', 'gm:b1', 'inbound', 'RECEIVED', interval '2 days', 'tahini for house B');
-- A guest of house A: g1 holds it, g2 does not.
SELECT pg_temp.letter('7e000000-0000-4000-8000-000000000001', NULL, 'guest', 'g@kitchen.example', 'gm:g1', 'inbound', 'RECEIVED', interval '2 days', 'Is the tahini gluten free?');
SELECT pg_temp.letter('7e000000-0000-4000-8000-000000000001', NULL, 'guest', 'g@kitchen.example', 'gm:g2', 'inbound', 'RECEIVED', interval '1 day', 'Thanks!');

SELECT pg_temp.ok(pg_temp.hits(false, '7f000000-0000-4000-8000-000000000001', NULL, NULL, 'tahini') = '["gm:t1", "gm:t2"]'::jsonb, 'H1-owner-hits-a-vendor-letter-and-a-sent-house-letter');
SELECT pg_temp.ok(pg_temp.hits(true, '7f000000-0000-4000-8000-000000000001', NULL, NULL, 'tahini') = '["gm:t1"]'::jsonb, 'H2-staff-hit-only-what-came-in');
SELECT pg_temp.ok(NOT (pg_temp.hits(false, '7f000000-0000-4000-8000-000000000001', NULL, NULL, 'tahini') ? 'gm:t3'), 'H3-a-draft-is-never-a-hit');
SELECT pg_temp.ok(NOT (pg_temp.hits(false, '7f000000-0000-4000-8000-000000000001', NULL, NULL, 'tahini') ? 'gm:t4'), 'H4-an-auto-reply-is-never-a-hit');
SELECT pg_temp.ok(NOT (pg_temp.hits(false, '7f000000-0000-4000-8000-000000000001', NULL, NULL, 'tahini') ? 'gm:b1'), 'H5-another-house-is-never-a-hit');
SELECT pg_temp.ok(pg_temp.hits(false, '7f000000-0000-4000-8000-000000000001', NULL, NULL, 'sukru') = '["gm:t6"]'::jsonb, 'H6-turkish-letters-match-as-the-search-does');
SELECT pg_temp.ok(pg_temp.hits(false, '7f000000-0000-4000-8000-000000000001', NULL, NULL, '   ') = '[]'::jsonb
  AND pg_temp.hits(false, '7f000000-0000-4000-8000-000000000001', NULL, NULL, NULL) = '[]'::jsonb, 'H7-no-search-no-hit');
SELECT pg_temp.ok(pg_temp.hits(false, NULL, 'guest', 'g@kitchen.example', 'tahini') = '["gm:g1"]'::jsonb, 'H8-a-guest-thread-is-a-hit-for-an-owner');
SELECT pg_temp.ok(pg_temp.hits(true, NULL, 'guest', 'g@kitchen.example', 'tahini') = '[]'::jsonb, 'H9-staff-never-hit-a-guest-thread');
SELECT pg_temp.ok(pg_temp.hits(false, NULL, 'guest', 'g@kitchen.example', 'tahini', '7e000000-0000-4000-8000-000000000002') = '[]'::jsonb, 'H10-another-house-guest-never');
SELECT pg_temp.ok(pg_temp.hits(false, '7f000000-0000-4000-8000-000000000001', NULL, NULL, 'tahini', '7e000000-0000-4000-8000-000000000002') = '["gm:b1"]'::jsonb, 'H11-house-b-sees-only-its-own');
SELECT pg_temp.ok(NOT has_function_privilege('authenticated', 'public.mail_thread_hit_keys(uuid, boolean, uuid, text, text, text)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.mail_thread_hit_keys(uuid, boolean, uuid, text, text, text)', 'EXECUTE'), 'G1-service-role-only');
rollback;
