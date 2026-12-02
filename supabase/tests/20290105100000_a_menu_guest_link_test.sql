-- menu_guest_links (r111 menu-g1). Self-asserting, one transaction, rolled
-- back. FAILS on a build without the migration (the table does not exist) and
-- PASSES with it: anon and authenticated read nothing, the token's shape is
-- held by the table, and one house has one link.

begin;

insert into public.restaurants (id, name, slug) values
  ('e1110000-0000-4000-8000-000000000001', 'Guest house', 'guest-house-g1'),
  ('e1110000-0000-4000-8000-000000000002', 'Other house', 'guest-other-g1');
insert into public.menu_guest_links (restaurant_id, token) values
  ('e1110000-0000-4000-8000-000000000001', 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA1'),
  ('e1110000-0000-4000-8000-000000000002', 'BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB-');

do $$
declare
  v_n int;
  v_denied boolean;
begin
  -- T1 RLS is on and the table holds no policy.
  if not (select relrowsecurity from pg_class where oid = 'public.menu_guest_links'::regclass) then
    raise exception 'T1: RLS is off on menu_guest_links';
  end if;
  select count(*) into v_n from pg_policies where schemaname = 'public' and tablename = 'menu_guest_links';
  if v_n <> 0 then raise exception 'T1: % policies on menu_guest_links, expected none', v_n; end if;

  -- T2 anon cannot select (no grant); neither can a signed-in person.
  if has_table_privilege('anon', 'public.menu_guest_links', 'select') then
    raise exception 'T2: anon may select menu_guest_links';
  end if;
  if has_table_privilege('authenticated', 'public.menu_guest_links', 'select') then
    raise exception 'T2: authenticated may select menu_guest_links';
  end if;

  -- T3 a token that is not 43 base64url characters is refused.
  v_denied := false;
  begin
    update public.menu_guest_links set token = 'short' where restaurant_id = 'e1110000-0000-4000-8000-000000000001';
  exception when check_violation then v_denied := true;
  end;
  if not v_denied then raise exception 'T3: a short token was accepted'; end if;

  -- T4 one link per house; one token per link.
  v_denied := false;
  begin
    insert into public.menu_guest_links (restaurant_id, token)
      values ('e1110000-0000-4000-8000-000000000001', 'CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC');
  exception when unique_violation then v_denied := true;
  end;
  if not v_denied then raise exception 'T4: a house took a second link'; end if;
  v_denied := false;
  begin
    update public.menu_guest_links set token = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA1'
      where restaurant_id = 'e1110000-0000-4000-8000-000000000002';
  exception when unique_violation then v_denied := true;
  end;
  if not v_denied then raise exception 'T4: two houses share a token'; end if;
end $$;

-- T5 as anon, a select is refused outright.
set local role anon;
do $$
begin
  perform 1 from public.menu_guest_links;
  raise exception 'T5: anon read menu_guest_links';
exception when insufficient_privilege then null;
end $$;
reset role;

rollback;
