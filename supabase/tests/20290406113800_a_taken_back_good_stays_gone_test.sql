-- r115 onboarding-r115-2: a taken-back good stays gone, and the low-stock
-- sweep's own note does not keep a good. One session, rolled back. The two
-- orders of the real race need two sessions: a_taken_back_good_two_sessions.sh.

begin;

do $$
declare
  h uuid; imp uuid; w uuid; g uuid; unused uuid; other uuid; v uuid; p uuid;
  out jsonb; bare text; n int;
begin
  -- G1: every column that names a good with no foreign key has the guard, one
  -- added later included (goods_reference_columns reads the catalogue).
  select string_agg(c.relname || '.' || a.attname, ', ') into bare
    from public.goods_reference_columns() r
    join pg_class c on c.relname = r.tbl and c.relnamespace = 'public'::regnamespace
    join pg_attribute a on a.attrelid = c.oid and a.attname = r.col
   where r.typ not like '%[]'
     and not exists (select 1 from pg_constraint k where k.contype = 'f' and k.conrelid = a.attrelid
                        and a.attnum = any(k.conkey) and k.confrelid = 'public.restaurant_inventory'::regclass)
     and not exists (select 1 from pg_trigger t where t.tgrelid = a.attrelid and t.tgenabled <> 'D'
                        and t.tgfoid = 'public.refuse_a_taken_back_good()'::regprocedure
                        and t.tgtype & 4 = 4 and t.tgtype & 16 = 16
                        and a.attnum = any(t.tgattr::int2[]));
  if bare is not null then raise exception 'G1: no guard on %', bare; end if;
  select count(*) into n from pg_trigger where tgfoid = 'public.refuse_a_taken_back_good()'::regprocedure;
  if n < 17 then raise exception 'G1: expected at least 17 guarded columns, got %', n; end if;

  insert into public.restaurants (name, slug) values ('Gone house', 'r115-gone-house') returning id into h;
  insert into public.goods_imports (restaurant_id, file_name) values (h, 'goods.csv') returning id into imp;
  insert into public.master_wine_library (wine_id, name, primary_type) values ('r115-gone', 'Gone wine', 'wine') returning id into w;
  insert into public.restaurant_inventory (restaurant_id, master_wine_id, stock_live, threshold_min, is_active, wine_name, import_id)
    values (h, w, 0, 6, true, 'Gone wine', imp) returning id into g;

  -- G2: a sheet's good is below its par the moment it lands, so the sweep
  -- notes it. The note is not a use: the good goes, and the note with it.
  if not exists (select 1 from public.v_low_stock_items where id = g) then
    raise exception 'G2: the sweep does not list a fresh sheet good, so this case tests nothing';
  end if;
  insert into public.inventory_alert_state (restaurant_id, inventory_id, last_alert_level) values (h, g, 'critical');
  out := public.take_back_goods_import(imp, h, null);
  if jsonb_array_length(out -> 'removed') <> 1 or jsonb_array_length(out -> 'kept') <> 0 then
    raise exception 'G2: the low-stock note kept the good: %', out;
  end if;
  if exists (select 1 from public.inventory_alert_state where inventory_id = g) then
    raise exception 'G2: the note outlived its good';
  end if;

  -- G3: a write that names the removed good is refused, as an insert and as a
  -- change of the column, whatever the column is called.
  begin
    insert into public.inventory_events (restaurant_id, inventory_id, event_type, idempotency_key) values (h, g, 'note', 'r115-g3');
    raise exception 'G3: a ledger row was written for a taken-back good';
  exception when foreign_key_violation then null;
  end;
  insert into public.providers (name, primary_contact) values ('Gone vendor', '{}') returning id into p;
  insert into public.vendor_promotions (provider_id, restaurant_id) values (p, h) returning id into v;
  begin
    update public.vendor_promotions set price_source_inventory_id = g where id = v;
    raise exception 'G3: a promotion was pointed at a taken-back good';
  exception when foreign_key_violation then null;
  end;

  -- a text column too: a good put in a storage zone.
  insert into public.storage_locations (restaurant_id, name, capacity_bottles) values (h, 'Gone rack', 12) returning id into v;
  begin
    insert into public.wine_location_mappings (restaurant_id, location_id, wine_id) values (h, v, g::text);
    raise exception 'G3: a taken-back good was put in a storage zone';
  exception when foreign_key_violation then null;
  end;

  -- G4: nothing else is refused: a good from no sheet, and an id that no
  -- sheet removed (the ledgers accept those today).
  insert into public.master_wine_library (wine_id, name, primary_type) values ('r115-plain', 'Plain wine', 'wine') returning id into w;
  insert into public.restaurant_inventory (restaurant_id, master_wine_id, stock_live, threshold_min, is_active, wine_name)
    values (h, w, 0, 6, true, 'Plain wine') returning id into other;
  unused := gen_random_uuid();
  insert into public.inventory_events (restaurant_id, inventory_id, event_type, idempotency_key)
    values (h, other, 'note', 'r115-g4a'), (h, unused, 'note', 'r115-g4b'), (h, null, 'note', 'r115-g4c');

  insert into public.wine_location_mappings (restaurant_id, location_id, wine_id) values (h, v, 'a-library-code');

  raise notice 'a taken-back good stays gone: G1-G4 passed';
end $$;

rollback;
