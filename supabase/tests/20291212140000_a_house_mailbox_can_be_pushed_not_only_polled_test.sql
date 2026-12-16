-- Gmail push state for the house inbox (DD-r115-11, mail-r115-7 1/3).
-- Self-asserting; one transaction, rolled back. FAILS on a build without the
-- migration (no table, no function) and PASSES with it.
--
--   P1  a push for a watched mailbox names its grant and house, fresh, and
--       stamps last_push_at and push_history_id.
--   P2  the same historyId again (a Pub/Sub redelivery) is not fresh; an older
--       one is not fresh and does not lower push_history_id; a newer one is.
--   P3  the address matches case- and space-blind; an unknown mailbox names nothing.
--   P4  a revoked grant is never named, even for its own mailbox.
--   P5  one mailbox watched by two houses' grants names both, each its own house.
--   P7  a watch row whose house is not its grant's house names nothing.
--   P8  a watch written over with another address starts with no pushes seen; a
--       renewal of the same mailbox keeps them.
--   P9  a new consent, a revoke and a house change each end the grant's watch; a
--       token refresh does not.
--   P6  a mixed-case address is refused by the table; anon cannot call the function.

begin;

insert into public.restaurants (id, name, slug) values
  ('f8000000-0000-4000-8000-00000000000a', 'Push house A', 'push-house-a'),
  ('f8000000-0000-4000-8000-00000000000b', 'Push house B', 'push-house-b');
insert into public.users (user_id, email, name) values
  ('f8400000-0000-4000-8000-000000000001', 'owner-a@push.test', 'Owner A'),
  ('f8400000-0000-4000-8000-000000000002', 'owner-b@push.test', 'Owner B'),
  ('f8400000-0000-4000-8000-000000000003', 'manager-a@push.test', 'Manager A');
insert into public.integration_oauth_connections (id, user_id, restaurant_id, provider, integration_id, revoked_at) values
  ('f8500000-0000-4000-8000-000000000001', 'f8400000-0000-4000-8000-000000000001', 'f8000000-0000-4000-8000-00000000000a', 'google', 'gmail_read', null),
  ('f8500000-0000-4000-8000-000000000002', 'f8400000-0000-4000-8000-000000000002', 'f8000000-0000-4000-8000-00000000000b', 'google', 'gmail_read', null),
  ('f8500000-0000-4000-8000-000000000003', 'f8400000-0000-4000-8000-000000000003', 'f8000000-0000-4000-8000-00000000000a', 'google', 'gmail_read', now());
insert into public.house_inbox_watches (connection_id, restaurant_id, account_email, watch_history_id, watch_expires_at) values
  ('f8500000-0000-4000-8000-000000000001', 'f8000000-0000-4000-8000-00000000000a', 'orders@house-a.test', 100, now() + interval '7 days'),
  ('f8500000-0000-4000-8000-000000000002', 'f8000000-0000-4000-8000-00000000000b', 'shared@both.test', 100, now() + interval '7 days'),
  ('f8500000-0000-4000-8000-000000000003', 'f8000000-0000-4000-8000-00000000000a', 'old@house-a.test', 100, now() + interval '7 days');

do $$
declare r record; n int;
begin
  select * into r from public.house_inbox_push_seen('orders@house-a.test', 120);
  if r.connection_id is distinct from 'f8500000-0000-4000-8000-000000000001' or r.restaurant_id is distinct from 'f8000000-0000-4000-8000-00000000000a' or r.fresh is not true then
    raise exception 'P1 FAIL: %', r;
  end if;
  if (select push_history_id from public.house_inbox_watches where connection_id = 'f8500000-0000-4000-8000-000000000001') <> 120
     or (select last_push_at from public.house_inbox_watches where connection_id = 'f8500000-0000-4000-8000-000000000001') is null then
    raise exception 'P1 FAIL: push not stamped';
  end if;
  raise notice 'P1 PASS';

  select fresh into r from public.house_inbox_push_seen('orders@house-a.test', 120);
  if r.fresh is not false then raise exception 'P2 FAIL: a redelivery was fresh'; end if;
  select fresh into r from public.house_inbox_push_seen('orders@house-a.test', 110);
  if r.fresh is not false then raise exception 'P2 FAIL: an older push was fresh'; end if;
  if (select push_history_id from public.house_inbox_watches where connection_id = 'f8500000-0000-4000-8000-000000000001') <> 120 then
    raise exception 'P2 FAIL: an older push lowered push_history_id';
  end if;
  select fresh into r from public.house_inbox_push_seen('orders@house-a.test', 121);
  if r.fresh is not true then raise exception 'P2 FAIL: a newer push was not fresh'; end if;
  raise notice 'P2 PASS';

  select count(*) into n from public.house_inbox_push_seen('  ORDERS@House-A.test ', 130);
  if n <> 1 then raise exception 'P3 FAIL: case/space-blind match gave %', n; end if;
  select count(*) into n from public.house_inbox_push_seen('nobody@else.test', 130);
  if n <> 0 then raise exception 'P3 FAIL: an unknown mailbox named %', n; end if;
  raise notice 'P3 PASS';

  select count(*) into n from public.house_inbox_push_seen('old@house-a.test', 130);
  if n <> 0 then raise exception 'P4 FAIL: a revoked grant was named'; end if;
  raise notice 'P4 PASS';

  -- Coming back from revoked takes the old watch row with it (P9), so it is made again.
  update public.integration_oauth_connections set revoked_at = null where id = 'f8500000-0000-4000-8000-000000000003';
  insert into public.house_inbox_watches (connection_id, restaurant_id, account_email)
    values ('f8500000-0000-4000-8000-000000000003', 'f8000000-0000-4000-8000-00000000000a', 'shared@both.test')
    on conflict (connection_id) do update set account_email = excluded.account_email;
  select count(*) into n from public.house_inbox_push_seen('shared@both.test', 200);
  if n <> 2 then raise exception 'P5 FAIL: two houses watching one mailbox gave %', n; end if;
  if exists (select 1 from public.house_inbox_push_seen('shared@both.test', 201) s
              join public.integration_oauth_connections c on c.id = s.connection_id
             where c.restaurant_id <> s.restaurant_id) then
    raise exception 'P5 FAIL: a grant was named under another house';
  end if;
  raise notice 'P5 PASS';

  -- P7: a watch row filed under a house that is not its grant's names nothing.
  update public.house_inbox_watches set restaurant_id = 'f8000000-0000-4000-8000-00000000000a'
   where connection_id = 'f8500000-0000-4000-8000-000000000002';
  select count(*) into n from public.house_inbox_push_seen('shared@both.test', 300);
  if n <> 1 then raise exception 'P7 FAIL: a watch under the wrong house was named (% rows)', n; end if;
  raise notice 'P7 PASS';

  begin
    insert into public.house_inbox_watches (connection_id, restaurant_id, account_email)
      values ('f8500000-0000-4000-8000-000000000002', 'f8000000-0000-4000-8000-00000000000b', 'Mixed@Case.test');
    raise exception 'P6 FAIL: a mixed-case address was stored';
  exception when check_violation or unique_violation then null;
  end;
  if has_function_privilege('anon', 'public.house_inbox_push_seen(text, bigint)', 'EXECUTE') then
    raise exception 'P6 FAIL: anon may call house_inbox_push_seen';
  end if;
  raise notice 'P6 PASS';

  -- P8: house A's grant, seen up to 130 (P3). Renewed for the same mailbox, then for another.
  insert into public.house_inbox_watches as w (connection_id, restaurant_id, account_email, watch_history_id, watch_expires_at)
    values ('f8500000-0000-4000-8000-000000000001', 'f8000000-0000-4000-8000-00000000000a', 'orders@house-a.test', 131, now() + interval '7 days')
    on conflict (connection_id) do update set account_email = excluded.account_email, watch_history_id = excluded.watch_history_id;
  select fresh into r from public.house_inbox_push_seen('orders@house-a.test', 130);
  if r.fresh is not false then raise exception 'P8 FAIL: a renewal forgot the pushes seen'; end if;
  insert into public.house_inbox_watches as w (connection_id, restaurant_id, account_email, watch_history_id, watch_expires_at)
    values ('f8500000-0000-4000-8000-000000000001', 'f8000000-0000-4000-8000-00000000000a', 'new@house-a.test', 5, now() + interval '7 days')
    on conflict (connection_id) do update set account_email = excluded.account_email, watch_history_id = excluded.watch_history_id;
  if (select last_push_at from public.house_inbox_watches where connection_id = 'f8500000-0000-4000-8000-000000000001') is not null then
    raise exception 'P8 FAIL: another mailbox kept the last push';
  end if;
  select fresh into r from public.house_inbox_push_seen('new@house-a.test', 6);
  if r.fresh is not true then raise exception 'P8 FAIL: another mailbox''s first push was a replay'; end if;
  raise notice 'P8 PASS';

  -- P9
  update public.integration_oauth_connections set access_token_encrypted = 'x', token_expires_at = now(), updated_at = now()
   where id = 'f8500000-0000-4000-8000-000000000001';
  if not exists (select 1 from public.house_inbox_watches where connection_id = 'f8500000-0000-4000-8000-000000000001') then
    raise exception 'P9 FAIL: a token refresh ended the watch';
  end if;
  insert into public.mcp_seal_challenges (id, actor_user_id, restaurant_id, tool_name, subject_kind, subject_id, args_hash, token_hash, expires_at)
    values ('f8600000-0000-4000-8000-000000000001', 'f8400000-0000-4000-8000-000000000001', 'f8000000-0000-4000-8000-00000000000a',
            'push-test', 'integration_grant', 'f8600000-0000-4000-8000-000000000002', repeat('a', 64), 'push-test-token', now() + interval '1 minute');
  insert into public.integration_consent_receipts (seal_id, user_id, restaurant_id, integration_id, disclosure_digest, disclosure_snapshot)
    values ('f8600000-0000-4000-8000-000000000001', 'f8400000-0000-4000-8000-000000000001', 'f8000000-0000-4000-8000-00000000000a', 'gmail_read', repeat('a', 64), '{}');
  update public.integration_oauth_connections set consent_receipt_id = 'f8600000-0000-4000-8000-000000000001'
   where id = 'f8500000-0000-4000-8000-000000000001';
  update public.integration_oauth_connections set revoked_at = now() where id = 'f8500000-0000-4000-8000-000000000003';
  update public.integration_oauth_connections set restaurant_id = 'f8000000-0000-4000-8000-00000000000a'
   where id = 'f8500000-0000-4000-8000-000000000002';
  select string_agg(connection_id::text, ', ') into r from public.house_inbox_watches where connection_id::text like 'f8500000%';
  if r.string_agg is not null then raise exception 'P9 FAIL: a watch outlived its grant: %', r; end if;
  raise notice 'P9 PASS';
end $$;

rollback;
