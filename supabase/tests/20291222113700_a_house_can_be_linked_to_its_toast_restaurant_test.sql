-- SQL tests for 20291222113700_a_house_can_be_linked_to_its_toast_restaurant.sql:
-- one guid names one house, and no client role reads or writes it.
--
-- Self-asserting; run with `psql -v ON_ERROR_STOP=1 -f` on a database built
-- from supabase/migrations. Synthetic fixtures, rolled back.
begin;

insert into public.restaurants (id, name, slug) values
  ('b1100000-0000-4000-8000-000000000001', 'SYNTHETIC Toast A', 'synthetic-toast-a'),
  ('b1100000-0000-4000-8000-000000000002', 'SYNTHETIC Toast B', 'synthetic-toast-b');

-- T1: a new house is not linked, and any number of houses may be unlinked.
do $$ begin
  if (select count(*) from public.restaurants where slug like 'synthetic-toast-%' and toast_restaurant_guid is null) <> 2 then
    raise exception 'T1: a new house must start unlinked';
  end if;
end $$;

-- T2: a guid another house holds is refused.
do $$ begin
  update public.restaurants set toast_restaurant_guid = 'synthetic-guid-1' where slug = 'synthetic-toast-a';
  begin
    update public.restaurants set toast_restaurant_guid = 'synthetic-guid-1' where slug = 'synthetic-toast-b';
    raise exception 'T2: two houses hold one Toast guid';
  exception when unique_violation then null;
  end;
end $$;

-- T3: a blank or padded guid is refused.
do $$
declare v text;
begin
  foreach v in array array['', ' ', ' synthetic-guid-2 '] loop
    begin
      update public.restaurants set toast_restaurant_guid = v where slug = 'synthetic-toast-b';
      raise exception 'T3: the guid "%" was accepted', v;
    exception when check_violation then null;
    end;
  end loop;
end $$;

-- T4: only the server reads or writes it, and RLS stands behind the grants.
do $$
declare r text;
begin
  foreach r in array array['anon', 'authenticated'] loop
    if has_column_privilege(r, 'public.restaurants', 'toast_restaurant_guid', 'SELECT, INSERT, UPDATE') then
      raise exception 'T4: % may read or write the Toast link', r;
    end if;
  end loop;
  if not has_column_privilege('service_role', 'public.restaurants', 'toast_restaurant_guid', 'SELECT') then
    raise exception 'T4: the gateway cannot read the Toast link';
  end if;
  if not (select relrowsecurity from pg_class where oid = 'public.restaurants'::regclass)
     or exists (select 1 from pg_policy where polrelid = 'public.restaurants'::regclass) then
    raise exception 'T4: restaurants is open to a client role through RLS';
  end if;
end $$;

rollback;
