-- Slice 4 SQL assertions. Every one must FAIL (or error) on the 107-migration
-- control and PASS on the 108-migration build.
--
-- Self-asserting since 2026-12-17, when CI started running every file here:
-- a failed check now RAISEs instead of printing `f` or a FAIL notice, and the
-- whole file is one transaction, rolled back, so T7's rows are not left behind.
\set ON_ERROR_STOP on
begin;

-- T1 the table exists
do $$ begin if not coalesce(((to_regclass('public.document_line_mappings') is not null)), false) then raise exception 'T1 FAILED'; end if; end $$;

-- T2 it is append-only by trigger (the same one document_corrections uses)
do $$ begin if not coalesce((exists(
  select 1 from pg_trigger
  where tgrelid = 'public.document_line_mappings'::regclass
    and tgname = 'document_line_mappings_append_only')), false) then raise exception 'T2 FAILED'; end if; end $$;

-- T3 linked_by points at public.users, NOT auth.users
do $$ begin if not coalesce((exists(
  select 1 from information_schema.constraint_column_usage ccu
  join information_schema.table_constraints tc on tc.constraint_name = ccu.constraint_name
  where tc.table_name = 'document_line_mappings' and tc.constraint_type = 'FOREIGN KEY'
    and ccu.table_schema = 'public' and ccu.table_name = 'users'
    and ccu.column_name = 'user_id')), false) then raise exception 'T3 FAILED'; end if; end $$;

-- T3b no FK from this table reaches auth.users
do $$ begin if not coalesce((not exists(
  select 1 from pg_constraint
  where conrelid = 'public.document_line_mappings'::regclass and contype = 'f'
    and confrelid = 'auth.users'::regclass)), false) then raise exception 'T3b FAILED'; end if; end $$;

-- T4 a `linked` act with no shelf is refused
do $$ declare accepted boolean := false; begin
  begin
    insert into public.document_line_mappings
      (restaurant_id, provider_id, key_kind, key_value, action, inventory_id)
    values (gen_random_uuid(), gen_random_uuid(), 'vendor_sku', 'X|2021', 'linked', null);
    accepted := true;
  exception when check_violation then raise notice 'T4 ok refused by the CHECK';
  end;
  if accepted then raise exception 'T4 FAILED: a linked act with no shelf was accepted'; end if;
end $$;

-- T5 an `unlinked` act naming a shelf is refused (an un-link asserts no item)
do $$ declare accepted boolean := false; begin
  begin
    insert into public.document_line_mappings
      (restaurant_id, provider_id, key_kind, key_value, action, inventory_id)
    values (gen_random_uuid(), gen_random_uuid(), 'vendor_sku', 'X|2021', 'unlinked', gen_random_uuid());
    accepted := true;
  exception when check_violation then raise notice 'T5 ok refused by the CHECK';
  end;
  if accepted then raise exception 'T5 FAILED: an unlinked act naming a shelf was accepted'; end if;
end $$;

-- T6 a key_kind outside the two named kinds is refused
do $$ declare accepted boolean := false; begin
  begin
    insert into public.document_line_mappings
      (restaurant_id, provider_id, key_kind, key_value, action, inventory_id)
    values (gen_random_uuid(), gen_random_uuid(), 'guessed', 'X', 'unlinked', null);
    accepted := true;
  exception when check_violation then raise notice 'T6 ok refused by the CHECK';
  end;
  if accepted then raise exception 'T6 FAILED: an unnamed key_kind was accepted'; end if;
end $$;

-- T7/T8/T9 a real row can be written, and cannot then be UPDATEd or DELETEd.
do $$
declare r uuid; p uuid; i uuid; m uuid; w uuid; changed boolean;
begin
  select id into r from public.restaurants limit 1;
  if r is null then
    insert into public.restaurants (id, name) values (gen_random_uuid(), 'T7 venue') returning id into r;
  end if;
  select id into i from public.restaurant_inventory where restaurant_id = r limit 1;
  if i is null then
    select id into w from public.master_wine_library limit 1;
    if w is null then
      insert into public.master_wine_library (wine_id, name, primary_type)
        values ('T7WINE', 'T7 wine', 'red') returning id into w;
    end if;
    insert into public.restaurant_inventory (id, restaurant_id, master_wine_id)
      values (gen_random_uuid(), r, w) returning id into i;
  end if;
  p := gen_random_uuid();

  insert into public.document_line_mappings
    (restaurant_id, provider_id, key_kind, key_value, action, inventory_id, source)
  values (r, p, 'vendor_sku', 'SYN-1|2021', 'linked', i, 'chosen') returning id into m;
  raise notice 'T7 ok a pairing was written';

  changed := false;
  begin
    update public.document_line_mappings set source = 'remembered' where id = m;
    changed := true;
  exception when others then raise notice 'T8 ok update refused: %', sqlerrm;
  end;
  if changed then raise exception 'T8 FAILED: the memory was UPDATEd'; end if;

  changed := false;
  begin
    delete from public.document_line_mappings where id = m;
    changed := true;
  exception when others then raise notice 'T9 ok delete refused: %', sqlerrm;
  end;
  if changed then raise exception 'T9 FAILED: the memory was DELETEd'; end if;
end $$;

-- T10 the read index the proposal uses exists, tenant-first
do $$ begin if not coalesce((exists(
  select 1 from pg_indexes
  where tablename = 'document_line_mappings'
    and indexdef like '%restaurant_id, provider_id, key_kind, key_value%')), false) then raise exception 'T10 FAILED'; end if; end $$;

-- T11 RLS is on (the new-tables-are-locked-down rule)
do $$ begin
  if not coalesce((select relrowsecurity from pg_class where oid = 'public.document_line_mappings'::regclass), false) then
    raise exception 'T11 FAILED';
  end if;
end $$;

rollback;
