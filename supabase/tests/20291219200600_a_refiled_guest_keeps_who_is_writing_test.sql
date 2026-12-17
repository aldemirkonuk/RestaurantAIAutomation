-- A re-filed guest keeps who is writing a reply on their threads.
-- Migration 20291219200600. Needs mail_thread_writers (20291219200500).
-- Run: psql -v ON_ERROR_STOP=1 -f <this file>, against a database built from
-- supabase/migrations. One transaction, rolled back; synthetic rows only.
--
--   R1  a writer's row under the guest moves to the vendor, with its times.
--   R2  where the same writer already has a vendor row on the same thread,
--       the later beat stands, one row (no primary-key clash).
--   R3  another house's row under the same address does not move.

begin;

insert into public.restaurants (id, name, slug) values
  ('f8000000-0000-4000-8000-00000000000a', 'Refile writers A', 'refile-writers-a'),
  ('f8000000-0000-4000-8000-00000000000b', 'Refile writers B', 'refile-writers-b');
insert into public.providers (id, restaurant_id, name, primary_contact) values
  ('f8100000-0000-4000-8000-00000000000a', 'f8000000-0000-4000-8000-00000000000a', 'Ege Balik', '{}');

insert into public.mail_thread_writers (restaurant_id, thread_key, person_key, user_id, since, at) values
  -- R1: writing under the guest only
  ('f8000000-0000-4000-8000-00000000000a', 'gm:t1', 'guest:ali@ege.example', 'f8400000-0000-4000-8000-000000000001', '2026-12-01 09:00+00', '2026-12-01 09:05+00'),
  -- R2: the same writer under the guest (later beat) and under the vendor (earlier)
  ('f8000000-0000-4000-8000-00000000000a', 'gm:t2', 'guest:ali@ege.example', 'f8400000-0000-4000-8000-000000000002', '2026-12-03 09:00+00', '2026-12-03 09:05+00'),
  ('f8000000-0000-4000-8000-00000000000a', 'gm:t2', 'vendor:f8100000-0000-4000-8000-00000000000a', 'f8400000-0000-4000-8000-000000000002', '2026-12-02 09:00+00', '2026-12-02 09:05+00'),
  -- R3: another house
  ('f8000000-0000-4000-8000-00000000000b', 'gm:t1', 'guest:ali@ege.example', 'f8400000-0000-4000-8000-000000000001', '2026-12-01 09:00+00', '2026-12-01 09:05+00');

select * from public.mail_refile_guest_as_vendor('f8000000-0000-4000-8000-00000000000a', 'ali@ege.example', 'f8100000-0000-4000-8000-00000000000a');

do $$
declare v text := 'vendor:f8100000-0000-4000-8000-00000000000a';
begin
  if (select at from public.mail_thread_writers
       where restaurant_id = 'f8000000-0000-4000-8000-00000000000a' and person_key = v
         and thread_key = 'gm:t1' and user_id = 'f8400000-0000-4000-8000-000000000001')
     is distinct from '2026-12-01 09:05+00'::timestamptz then
    raise exception 'R1 FAIL: the writer''s row did not move to the vendor with its beat';
  end if;
  if exists (select 1 from public.mail_thread_writers
              where restaurant_id = 'f8000000-0000-4000-8000-00000000000a' and person_key = 'guest:ali@ege.example') then
    raise exception 'R1 FAIL: a writer''s row is left under the guest';
  end if;
  raise notice 'R1 PASS: a writer under the guest is under the vendor';

  if (select count(*) from public.mail_thread_writers
       where restaurant_id = 'f8000000-0000-4000-8000-00000000000a' and thread_key = 'gm:t2'
         and user_id = 'f8400000-0000-4000-8000-000000000002') <> 1
     or (select at from public.mail_thread_writers
          where restaurant_id = 'f8000000-0000-4000-8000-00000000000a' and person_key = v
            and thread_key = 'gm:t2' and user_id = 'f8400000-0000-4000-8000-000000000002')
        is distinct from '2026-12-03 09:05+00'::timestamptz then
    raise exception 'R2 FAIL: the later beat did not stand alone under the vendor';
  end if;
  raise notice 'R2 PASS: the later beat stands, one row';

  if not exists (select 1 from public.mail_thread_writers
                  where restaurant_id = 'f8000000-0000-4000-8000-00000000000b' and person_key = 'guest:ali@ege.example') then
    raise exception 'R3 FAIL: another house''s row moved';
  end if;
  raise notice 'R3 PASS: another house is untouched';
end $$;

rollback;
