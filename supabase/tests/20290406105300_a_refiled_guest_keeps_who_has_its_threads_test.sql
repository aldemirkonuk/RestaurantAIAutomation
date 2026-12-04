-- r112 mail review (on #2943): a re-filed guest keeps who has their threads.
-- Migration 20290406105300. Needs mail_thread_holders (20290406104900, #2864).
--
-- Self-asserting: every block raises on a failure. Run it on a database built
-- from supabase/migrations with both. It must FAIL on a build with only
-- 20290406104800 (the holder row stays under the guest) and PASS with the
-- redefinition. One transaction, rolled back.
--
--   H1  a hold under the guest moves to the vendor, with its holder and time.
--   H2  where the vendor already has a hold on the same thread, the newer of
--       the two stands, and one row is left (no primary-key clash).
--   H3  another house's hold under the same address, and another guest's
--       hold, do not move.

begin;

insert into public.restaurants (id, name, slug) values
  ('f7000000-0000-4000-8000-00000000000a', 'Refile holders A', 'refile-holders-a'),
  ('f7000000-0000-4000-8000-00000000000b', 'Refile holders B', 'refile-holders-b');
insert into public.providers (id, restaurant_id, name, primary_contact) values
  ('f7100000-0000-4000-8000-00000000000a', 'f7000000-0000-4000-8000-00000000000a', 'Ege Balik', '{}');

insert into public.mail_thread_holders (restaurant_id, person_key, thread_key, held_by, held_at) values
  -- H1: held under the guest only
  ('f7000000-0000-4000-8000-00000000000a', 'guest:ali@ege.example', 'gm:t1', 'f7400000-0000-4000-8000-000000000001', '2026-12-01 09:00+00'),
  -- H2: held under the guest (newer) and under the vendor (older); and the reverse
  ('f7000000-0000-4000-8000-00000000000a', 'guest:ali@ege.example', 'gm:t2', 'f7400000-0000-4000-8000-000000000001', '2026-12-03 09:00+00'),
  ('f7000000-0000-4000-8000-00000000000a', 'vendor:f7100000-0000-4000-8000-00000000000a', 'gm:t2', 'f7400000-0000-4000-8000-000000000002', '2026-12-02 09:00+00'),
  ('f7000000-0000-4000-8000-00000000000a', 'guest:ali@ege.example', 'gm:t3', 'f7400000-0000-4000-8000-000000000001', '2026-12-02 09:00+00'),
  ('f7000000-0000-4000-8000-00000000000a', 'vendor:f7100000-0000-4000-8000-00000000000a', 'gm:t3', 'f7400000-0000-4000-8000-000000000002', '2026-12-03 09:00+00'),
  -- H3: not this house's guest
  ('f7000000-0000-4000-8000-00000000000b', 'guest:ali@ege.example', 'gm:t1', 'f7400000-0000-4000-8000-000000000001', '2026-12-01 09:00+00'),
  ('f7000000-0000-4000-8000-00000000000a', 'guest:jane@guest.example', 'gm:j', 'f7400000-0000-4000-8000-000000000001', '2026-12-01 09:00+00');

select * from public.mail_refile_guest_as_vendor('f7000000-0000-4000-8000-00000000000a', 'ali@ege.example', 'f7100000-0000-4000-8000-00000000000a');

do $$
declare v text := 'vendor:f7100000-0000-4000-8000-00000000000a';
begin
  if (select held_by::text from public.mail_thread_holders
       where restaurant_id = 'f7000000-0000-4000-8000-00000000000a' and person_key = v and thread_key = 'gm:t1')
     is distinct from 'f7400000-0000-4000-8000-000000000001' then
    raise exception 'H1 FAIL: the hold did not move to the vendor with its holder';
  end if;
  raise notice 'H1 PASS: a hold under the guest is under the vendor';

  if (select count(*) from public.mail_thread_holders
       where restaurant_id = 'f7000000-0000-4000-8000-00000000000a' and thread_key = 'gm:t2') <> 1
     or (select held_by::text from public.mail_thread_holders
          where restaurant_id = 'f7000000-0000-4000-8000-00000000000a' and person_key = v and thread_key = 'gm:t2')
        is distinct from 'f7400000-0000-4000-8000-000000000001' then
    raise exception 'H2 FAIL: the newer guest hold did not stand alone under the vendor';
  end if;
  if (select count(*) from public.mail_thread_holders
       where restaurant_id = 'f7000000-0000-4000-8000-00000000000a' and thread_key = 'gm:t3') <> 1
     or (select held_by::text from public.mail_thread_holders
          where restaurant_id = 'f7000000-0000-4000-8000-00000000000a' and person_key = v and thread_key = 'gm:t3')
        is distinct from 'f7400000-0000-4000-8000-000000000002' then
    raise exception 'H2 FAIL: the newer vendor hold did not stand alone';
  end if;
  raise notice 'H2 PASS: where both have the thread, the newer hold stands, one row';

  if exists (select 1 from public.mail_thread_holders
              where restaurant_id = 'f7000000-0000-4000-8000-00000000000a' and person_key = 'guest:ali@ege.example') then
    raise exception 'H1 FAIL: a hold is left under the guest';
  end if;
  if not exists (select 1 from public.mail_thread_holders
                  where restaurant_id = 'f7000000-0000-4000-8000-00000000000b' and person_key = 'guest:ali@ege.example')
     or not exists (select 1 from public.mail_thread_holders
                     where person_key = 'guest:jane@guest.example') then
    raise exception 'H3 FAIL: another house''s or another guest''s hold moved';
  end if;
  raise notice 'H3 PASS: another house and another guest are untouched';
end $$;

rollback;
