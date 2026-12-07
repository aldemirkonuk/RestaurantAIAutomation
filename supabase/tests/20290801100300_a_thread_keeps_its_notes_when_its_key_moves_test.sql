-- a_thread_keeps_its_notes_when_its_key_moves: when a letter's thread_key
-- moves (mail_threads_rejoin, or the send giving it a Gmail thread), the
-- house's notes, holder and Not now under the old key follow it.
-- Synthetic rows only; everything rolls back.
\set ON_ERROR_STOP 1
begin;

ALTER TABLE public.procurement_conversations DROP CONSTRAINT IF EXISTS procurement_conversations_order_id_fkey,
  DROP CONSTRAINT IF EXISTS procurement_conversations_provider_id_fkey,
  DROP CONSTRAINT IF EXISTS procurement_conversations_restaurant_id_fkey,
  DROP CONSTRAINT IF EXISTS procurement_conversations_send_requested_by_fkey;
ALTER TABLE public.mail_thread_notes DROP CONSTRAINT IF EXISTS mail_thread_notes_restaurant_id_fkey;
ALTER TABLE public.mail_thread_holders DROP CONSTRAINT IF EXISTS mail_thread_holders_restaurant_id_fkey;
ALTER TABLE public.mail_thread_snoozes DROP CONSTRAINT IF EXISTS mail_thread_snoozes_restaurant_id_fkey,
  DROP CONSTRAINT IF EXISTS mail_thread_snoozes_provider_id_fkey;

CREATE OR REPLACE FUNCTION pg_temp.ok(cond boolean, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF cond IS NOT TRUE THEN RAISE EXCEPTION 'FAIL %', label; END IF; RAISE NOTICE 'PASS %', label; END $$;

CREATE OR REPLACE FUNCTION pg_temp.house(p text) RETURNS uuid LANGUAGE sql AS $$
  SELECT CASE p WHEN 'A' THEN 'a0000000-0000-4000-8000-00000000000a'
                ELSE 'b0000000-0000-4000-8000-00000000000b' END::uuid $$;

CREATE OR REPLACE FUNCTION pg_temp.letter(p_id text, p_house text, p_gm text, p_key text, p_at timestamptz)
RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.procurement_conversations
    (id, restaurant_id, provider_id, direction, channel, message_text, gmail_thread_id,
     email_headers, thread_key, created_at)
  VALUES (p_id::uuid, pg_temp.house(p_house), 'd3000000-0000-4000-8000-000000000001',
          'outbound', 'email', 'Hello', p_gm, '{}'::jsonb, p_key, p_at) $$;

CREATE OR REPLACE FUNCTION pg_temp.note(p_house text, p_key text, p_body text) RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.mail_thread_notes (restaurant_id, person_key, thread_key, body, written_by)
  VALUES (pg_temp.house(p_house), 'vendor:d3000000-0000-4000-8000-000000000001', p_key, p_body,
          'e0000000-0000-4000-8000-00000000000e') $$;

CREATE OR REPLACE FUNCTION pg_temp.hold(p_house text, p_key text, p_by text, p_at timestamptz) RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.mail_thread_holders (restaurant_id, person_key, thread_key, held_by, held_at)
  VALUES (pg_temp.house(p_house), 'vendor:d3000000-0000-4000-8000-000000000001', p_key, p_by::uuid, p_at) $$;

CREATE OR REPLACE FUNCTION pg_temp.snooze(p_house text, p_key text, p_until timestamptz) RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.mail_thread_snoozes (restaurant_id, provider_id, thread_key, until, set_at)
  VALUES (pg_temp.house(p_house), 'd3000000-0000-4000-8000-000000000001', p_key, p_until, now()) $$;

CREATE OR REPLACE FUNCTION pg_temp.rows_under(p_house text, p_key text) RETURNS bigint LANGUAGE sql AS $$
  SELECT (SELECT count(*) FROM public.mail_thread_notes WHERE restaurant_id = pg_temp.house(p_house) AND thread_key = p_key)
       + (SELECT count(*) FROM public.mail_thread_holders WHERE restaurant_id = pg_temp.house(p_house) AND thread_key = p_key)
       + (SELECT count(*) FROM public.mail_thread_snoozes WHERE restaurant_id = pg_temp.house(p_house) AND thread_key = p_key) $$;

CREATE OR REPLACE FUNCTION pg_temp.key(p_id text) RETURNS text LANGUAGE sql AS $$
  SELECT c.thread_key FROM public.procurement_conversations c WHERE c.id = p_id::uuid $$;

-- House A: one Gmail thread split under two keys, each with its own rows.
SELECT pg_temp.letter('11111111-0000-4000-8000-000000000001', 'A', 'G1', 'rk:one', now() - interval '3 days');
SELECT pg_temp.letter('11111111-0000-4000-8000-000000000002', 'A', 'G1', 'rk:two', now() - interval '2 days');
SELECT pg_temp.note('A', 'rk:one', 'Asked for the Friday slot');
SELECT pg_temp.note('A', 'rk:two', 'Price confirmed');
SELECT pg_temp.hold('A', 'rk:one', 'e0000000-0000-4000-8000-000000000001', now() - interval '3 hours');
SELECT pg_temp.hold('A', 'rk:two', 'e0000000-0000-4000-8000-000000000002', now() - interval '1 hour');
SELECT pg_temp.snooze('A', 'rk:one', now() + interval '1 day');
SELECT pg_temp.snooze('A', 'rk:two', now() + interval '5 days');
-- House B carries the same key text; none of its rows are A's.
SELECT pg_temp.letter('22222222-0000-4000-8000-000000000001', 'B', NULL, 'rk:one', now() - interval '3 days');
SELECT pg_temp.note('B', 'rk:one', 'House B note');
SELECT pg_temp.note('B', 'rk:two', 'House B note with no letter');

SELECT * FROM public.mail_threads_rejoin();

SELECT pg_temp.ok(pg_temp.key('11111111-0000-4000-8000-000000000001') = 'gm:G1'
              AND pg_temp.key('11111111-0000-4000-8000-000000000002') = 'gm:G1',
  'T0 the rejoin writes one key on both letters');
SELECT pg_temp.ok((SELECT array_agg(body ORDER BY body) FROM public.mail_thread_notes
                   WHERE restaurant_id = pg_temp.house('A') AND thread_key = 'gm:G1')
                  = ARRAY['Asked for the Friday slot', 'Price confirmed'],
  'T1 both halves'' notes are on the joined thread');
SELECT pg_temp.ok((SELECT count(*) FROM public.mail_thread_holders
                   WHERE restaurant_id = pg_temp.house('A') AND thread_key = 'gm:G1') = 1
              AND (SELECT held_by FROM public.mail_thread_holders
                   WHERE restaurant_id = pg_temp.house('A') AND thread_key = 'gm:G1')
                  = 'e0000000-0000-4000-8000-000000000002',
  'T2 one holder stays, the newer hold');
SELECT pg_temp.ok((SELECT count(*) FROM public.mail_thread_snoozes
                   WHERE restaurant_id = pg_temp.house('A') AND thread_key = 'gm:G1') = 1
              AND (SELECT until FROM public.mail_thread_snoozes
                   WHERE restaurant_id = pg_temp.house('A') AND thread_key = 'gm:G1')
                  < now() + interval '2 days',
  'T3 one Not now stays, the one that ends sooner');
SELECT pg_temp.ok(pg_temp.rows_under('A', 'rk:one') = 0 AND pg_temp.rows_under('A', 'rk:two') = 0,
  'T4 nothing of house A is left under a key no letter carries');
SELECT pg_temp.ok(pg_temp.rows_under('B', 'rk:one') = 1 AND pg_temp.rows_under('B', 'rk:two') = 1
              AND pg_temp.key('22222222-0000-4000-8000-000000000001') = 'rk:one',
  'T5 another house''s rows under the same key text stay where they are');

-- A key one letter leaves while another stays: that thread still shows, and keeps its rows.
SELECT pg_temp.letter('11111111-0000-4000-8000-000000000003', 'A', NULL, 'rk:three', now() - interval '2 days');
SELECT pg_temp.letter('11111111-0000-4000-8000-000000000004', 'A', NULL, 'rk:three', now() - interval '1 day');
SELECT pg_temp.note('A', 'rk:three', 'Still here');
UPDATE public.procurement_conversations SET thread_key = 'rk:four'
WHERE id = '11111111-0000-4000-8000-000000000003';
SELECT pg_temp.ok(pg_temp.rows_under('A', 'rk:three') = 1 AND pg_temp.rows_under('A', 'rk:four') = 0,
  'T6 rows stay under a key a letter of the house still carries');

-- The send gives a new thread its Gmail thread: the UPDATE names only the
-- Gmail column, and the thread-key trigger moves the key.
SELECT pg_temp.letter('11111111-0000-4000-8000-000000000005', 'A', NULL, NULL, now() - interval '1 hour');
SELECT pg_temp.note('A', pg_temp.key('11111111-0000-4000-8000-000000000005'), 'Waiting for 09:00');
SELECT pg_temp.snooze('A', pg_temp.key('11111111-0000-4000-8000-000000000005'), now() + interval '1 day');
CREATE TEMP TABLE before_send AS SELECT pg_temp.key('11111111-0000-4000-8000-000000000005') AS k;
UPDATE public.procurement_conversations SET gmail_thread_id = 'G5'
WHERE id = '11111111-0000-4000-8000-000000000005';
SELECT pg_temp.ok(pg_temp.key('11111111-0000-4000-8000-000000000005') = 'gm:G5'
              AND (SELECT k FROM before_send) <> 'gm:G5',
  'T7 the send moves the new thread to its Gmail thread''s key');
SELECT pg_temp.ok(pg_temp.rows_under('A', 'gm:G5') = 2
              AND pg_temp.rows_under('A', (SELECT k FROM before_send)) = 0,
  'T8 the note and the Not now set while it waited follow it');

rollback;
