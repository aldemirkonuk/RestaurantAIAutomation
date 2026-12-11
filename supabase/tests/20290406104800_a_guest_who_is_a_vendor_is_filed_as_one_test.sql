-- r112 mail-gap g6: mail_refile_guest_as_vendor. Migration 20290406104800.
--
-- Self-asserting: every block raises on a failure, so `psql -v ON_ERROR_STOP=1
-- -f` or the PGlite harness stops at the first one. Run it on a database built
-- from supabase/migrations. It must FAIL on a build without 20290406104800 (no
-- such function) and PASS with it. One transaction, rolled back.
--
-- What it pins:
--   T1  1001 guest letters + 1 house reply move (past one page of 1000), with
--       their grant stamp, headers and thread key unchanged; the count is said.
--   T2  the same address in ANOTHER house is untouched, and so is another
--       guest of this house, and a team row with the same address.
--   T3  the house's notes under the guest move to the vendor; the other
--       house's notes under the same address do not.
--   T4  another house's vendor and a deleted vendor are refused before any row
--       moves; so is an empty address.
--   T5  run twice, the second run moves nothing.
--   T6  only the service role may call it.

begin;

insert into public.restaurants (id, name, slug) values
  ('f6000000-0000-4000-8000-00000000000a', 'Refile house A', 'refile-house-a-g6'),
  ('f6000000-0000-4000-8000-00000000000b', 'Refile house B', 'refile-house-b-g6');
insert into public.providers (id, restaurant_id, name, primary_contact) values
  ('f6100000-0000-4000-8000-00000000000a', 'f6000000-0000-4000-8000-00000000000a', 'Ege Balik', '{}'),
  ('f6100000-0000-4000-8000-00000000000b', 'f6000000-0000-4000-8000-00000000000b', 'Vendor of B', '{}');
insert into public.providers (id, restaurant_id, name, primary_contact, deleted_at) values
  ('f6100000-0000-4000-8000-0000000000dd', 'f6000000-0000-4000-8000-00000000000a', 'Gone vendor', '{}', now());

insert into public.users (user_id, email, name) values
  ('f6400000-0000-4000-8000-000000000001', 'g6-owner-a@example.test', 'Owner A');
insert into public.integration_oauth_connections (id, restaurant_id, user_id, provider, integration_id) values
  ('f6200000-0000-4000-8000-00000000000a', 'f6000000-0000-4000-8000-00000000000a',
   'f6400000-0000-4000-8000-000000000001', 'google', 'gmail_read_all');

-- House A: 1001 letters from the guest (mixed case on the stored address of one),
-- stamped by a grant, and one house reply to them (no stamp).
insert into public.procurement_conversations
  (restaurant_id, channel, direction, kind, from_address, message_text, email_headers, mirrored_by_grant_id, thread_key)
select 'f6000000-0000-4000-8000-00000000000a', 'email', 'inbound', 'guest',
       case when i = 1 then 'Ali@Ege.example' else 'ali@ege.example' end,
       'letter ' || i, jsonb_build_object('from', 'Ali <ali@ege.example>', 'n', i),
       'f6200000-0000-4000-8000-00000000000a', 'gm:t' || (i % 7)
  from generate_series(1, 1001) i;
insert into public.procurement_conversations
  (id, restaurant_id, channel, direction, kind, from_address, message_text, email_headers, thread_key, status)
values
  ('f6300000-0000-4000-8000-000000000001', 'f6000000-0000-4000-8000-00000000000a', 'email', 'outbound', 'guest',
   'ali@ege.example', 'our reply', '{"answers":"x"}', 'gm:t1', 'SENT'),
  -- Another guest of house A, and a team row with the same address: untouched.
  ('f6300000-0000-4000-8000-000000000002', 'f6000000-0000-4000-8000-00000000000a', 'email', 'inbound', 'guest',
   'jane@guest.example', 'not ali', '{}', 'gm:j', null),
  ('f6300000-0000-4000-8000-000000000003', 'f6000000-0000-4000-8000-00000000000a', 'email', 'inbound', 'team',
   'ali@ege.example', 'team row', '{}', 'gm:team', null),
  -- House B: the same address, a guest there. Untouched.
  ('f6300000-0000-4000-8000-000000000004', 'f6000000-0000-4000-8000-00000000000b', 'email', 'inbound', 'guest',
   'ali@ege.example', 'house B', '{}', 'gm:b', null);

insert into public.mail_thread_notes (restaurant_id, person_key, thread_key, body, written_by) values
  ('f6000000-0000-4000-8000-00000000000a', 'guest:ali@ege.example', 'gm:t1', 'Asked about peanuts', 'f6400000-0000-4000-8000-000000000001'),
  ('f6000000-0000-4000-8000-00000000000a', 'guest:jane@guest.example', 'gm:j', 'Another guest', 'f6400000-0000-4000-8000-000000000001'),
  ('f6000000-0000-4000-8000-00000000000b', 'guest:ali@ege.example', 'gm:b', 'House B note', 'f6400000-0000-4000-8000-000000000001');

create temp table g6_before as
  select id, mirrored_by_grant_id, email_headers, thread_key, message_text
    from public.procurement_conversations
   where restaurant_id = 'f6000000-0000-4000-8000-00000000000a' and kind = 'guest' and lower(from_address) = 'ali@ege.example';

-- T4 first: refused before any row moves.
do $$
begin
  begin
    perform public.mail_refile_guest_as_vendor('f6000000-0000-4000-8000-00000000000a', 'ali@ege.example', 'f6100000-0000-4000-8000-00000000000b');
    raise exception 'T4 FAIL: another house''s vendor was accepted';
  exception when sqlstate 'P0002' then null;
  end;
  begin
    perform public.mail_refile_guest_as_vendor('f6000000-0000-4000-8000-00000000000a', 'ali@ege.example', 'f6100000-0000-4000-8000-0000000000dd');
    raise exception 'T4 FAIL: a deleted vendor was accepted';
  exception when sqlstate 'P0002' then null;
  end;
  begin
    perform public.mail_refile_guest_as_vendor('f6000000-0000-4000-8000-00000000000a', '  ', 'f6100000-0000-4000-8000-00000000000a');
    raise exception 'T4 FAIL: an empty address was accepted';
  exception when sqlstate '22023' then null;
  end;
  if (select count(*) from public.procurement_conversations
       where restaurant_id = 'f6000000-0000-4000-8000-00000000000a' and kind = 'vendor') <> 0 then
    raise exception 'T4 FAIL: a refused call moved rows';
  end if;
  raise notice 'T4 PASS: another house''s vendor, a deleted vendor and no address are refused before any row moves';
end $$;

-- T1 + T3: the re-file.
do $$
declare r record;
begin
  select * into r from public.mail_refile_guest_as_vendor('f6000000-0000-4000-8000-00000000000a', ' ALI@ege.example ', 'f6100000-0000-4000-8000-00000000000a');
  if r.letters <> 1002 then raise exception 'T1 FAIL: % letters moved, 1002 expected', r.letters; end if;
  if r.notes <> 1 then raise exception 'T3 FAIL: % notes moved, 1 expected', r.notes; end if;
  if exists (select 1 from public.procurement_conversations
              where restaurant_id = 'f6000000-0000-4000-8000-00000000000a' and kind = 'guest' and lower(from_address) = 'ali@ege.example') then
    raise exception 'T1 FAIL: a guest row of that address is left';
  end if;
  if exists (
    select 1 from g6_before b join public.procurement_conversations c using (id)
     where c.kind <> 'vendor' or c.provider_id is distinct from 'f6100000-0000-4000-8000-00000000000a'
        or c.mirrored_by_grant_id is distinct from b.mirrored_by_grant_id
        or c.email_headers <> b.email_headers or c.thread_key <> b.thread_key or c.message_text <> b.message_text
  ) then
    raise exception 'T1 FAIL: a moved row lost its stamp, headers, thread key or text, or is not the vendor''s';
  end if;
  if (select count(*) from g6_before b join public.procurement_conversations c using (id)
       where c.mirrored_by_grant_id = 'f6200000-0000-4000-8000-00000000000a') <> 1001 then
    raise exception 'T1 FAIL: the grant stamps were not all kept';
  end if;
  raise notice 'T1 PASS: 1002 letters (past one page) are the vendor''s, every grant stamp, header and thread key kept';
  if not exists (select 1 from public.mail_thread_notes
                  where restaurant_id = 'f6000000-0000-4000-8000-00000000000a'
                    and person_key = 'vendor:f6100000-0000-4000-8000-00000000000a' and body = 'Asked about peanuts') then
    raise exception 'T3 FAIL: the note did not move to the vendor';
  end if;
  raise notice 'T3 PASS: the house''s note under the guest is now under the vendor';
end $$;

-- T2 + T3: nothing else moved.
do $$
begin
  if (select kind || '/' || coalesce(provider_id::text, '-') from public.procurement_conversations where id = 'f6300000-0000-4000-8000-000000000004') <> 'guest/-' then
    raise exception 'T2 FAIL: the other house''s letter from the same address moved';
  end if;
  if (select kind from public.procurement_conversations where id = 'f6300000-0000-4000-8000-000000000002') <> 'guest' then
    raise exception 'T2 FAIL: another guest of this house moved';
  end if;
  if (select kind from public.procurement_conversations where id = 'f6300000-0000-4000-8000-000000000003') <> 'team' then
    raise exception 'T2 FAIL: a team row with the same address moved';
  end if;
  if (select person_key from public.mail_thread_notes where body = 'House B note') <> 'guest:ali@ege.example'
     or (select person_key from public.mail_thread_notes where body = 'Another guest') <> 'guest:jane@guest.example' then
    raise exception 'T3 FAIL: a note of another house or another guest moved';
  end if;
  raise notice 'T2 PASS: the other house, another guest and a team row are untouched';
end $$;

-- T5: idempotent.
do $$
declare r record;
begin
  select * into r from public.mail_refile_guest_as_vendor('f6000000-0000-4000-8000-00000000000a', 'ali@ege.example', 'f6100000-0000-4000-8000-00000000000a');
  if r.letters <> 0 or r.notes <> 0 then raise exception 'T5 FAIL: a second run moved % letters and % notes', r.letters, r.notes; end if;
  raise notice 'T5 PASS: a second run moves nothing';
end $$;

-- T6: service role only, invoker.
do $$
declare p oid := 'public.mail_refile_guest_as_vendor(uuid, text, uuid)'::regprocedure;
begin
  if has_function_privilege('anon', p, 'execute') or has_function_privilege('authenticated', p, 'execute') then
    raise exception 'T6 FAIL: anon or authenticated may call it';
  end if;
  if not has_function_privilege('service_role', p, 'execute') then
    raise exception 'T6 FAIL: the service role may not call it';
  end if;
  if (select prosecdef from pg_proc where oid = p) then raise exception 'T6 FAIL: it is SECURITY DEFINER'; end if;
  raise notice 'T6 PASS: service role only, SECURITY INVOKER';
end $$;

rollback;
