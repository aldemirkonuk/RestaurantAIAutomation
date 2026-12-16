-- r115 onboarding-r115-2 (DD-r114-21): take_back_goods_import removes only the
-- goods a sheet made that nothing has touched, and keeps the rest with a
-- reason. Self-asserting; everything runs in one transaction and is rolled
-- back. No denied call is attempted (privilege reads only: the local
-- supabase/postgres 17.6.1.106 image crashes on an EXECUTE denial).

begin;

do $$
declare
  f constant text := 'public.take_back_goods_import(uuid, uuid, uuid)';
  h_a uuid; h_b uuid; who uuid;
  imp uuid; imp_old uuid;
  mw uuid[] := '{}';
  g uuid[] := '{}';
  other uuid;
  i int;
  out jsonb;
  kept jsonb;
  n int;
  r text;
  w text;
begin
  -- P1: browser roles cannot run it, PUBLIC included; the gateway can.
  if has_function_privilege('anon', f, 'EXECUTE') or has_function_privilege('authenticated', f, 'EXECUTE') then
    raise exception 'P1: a browser role can execute take_back_goods_import';
  end if;
  if exists (select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
              where p.oid = f::regprocedure and a.grantee = 0 and a.privilege_type = 'EXECUTE') then
    raise exception 'P1: PUBLIC holds EXECUTE on take_back_goods_import';
  end if;
  if not has_function_privilege('service_role', f, 'EXECUTE') then
    raise exception 'P1: service_role cannot execute take_back_goods_import';
  end if;
  -- P2: SECURITY DEFINER with an empty search_path.
  if not (select prosecdef and proconfig @> array['search_path=""'] from pg_proc where oid = f::regprocedure) then
    raise exception 'P2: not SECURITY DEFINER with search_path=""';
  end if;
  -- P3: the sheet table is closed to browser roles (RLS on, no grant).
  if has_table_privilege('authenticated', 'public.goods_imports', 'SELECT')
     or not (select relrowsecurity from pg_class where oid = 'public.goods_imports'::regclass) then
    raise exception 'P3: goods_imports is readable by a browser role or has RLS off';
  end if;

  insert into public.restaurants (name, slug) values ('Sheet house', 'r115-sheet-house') returning id into h_a;
  insert into public.restaurants (name, slug) values ('Other house', 'r115-other-house') returning id into h_b;
  insert into public.users (email, name, restaurant_id) values ('owner@sheet.test', 'Owner', h_a) returning user_id into who;
  insert into public.goods_imports (restaurant_id, actor_user_id, file_name) values (h_a, who, 'goods.csv') returning id into imp;

  -- Seven goods as the sheet's create path makes them (inventory.service
  -- receiveBulkLine createOnly insert), each on its own library wine.
  for i in 1..7 loop
    insert into public.master_wine_library (wine_id, name, primary_type)
      values ('r115-' || i, 'Sheet wine ' || i, 'wine') returning id into other;
    mw := mw || other;
    insert into public.restaurant_inventory
      (restaurant_id, master_wine_id, stock_live, threshold_min, threshold_max, is_active, wine_name,
       stated_cost, stated_cost_currency, import_id)
    values (h_a, other, 0, 2, 24, true, 'Sheet wine ' || i, 9.50, 'USD', imp)
    returning id into other;
    g := g || other;
    -- priceOnAdd: the price the sheet carried, through the one writer.
    perform public.set_house_menu_price(h_a, other, true, 40 + i, false, null, 'manual', who,
                                        null, 'set when the wine was added', null, null, null);
  end loop;

  -- M1 (the measurement the brief asked for): after the create path, nothing
  -- but menu_price_versions points at a sheet good.
  select count(*) into n from public.menu_price_versions where inventory_id = any(g);
  if n < 7 then raise exception 'M1: expected the create path to write menu_price_versions, got %', n; end if;
  if exists (select 1 from public.pos_item_mappings where inventory_id = any(g))
     or exists (select 1 from public.stock_counts where inventory_id = any(g))
     or exists (select 1 from public.inventory_lots where inventory_id = any(g))
     or exists (select 1 from public.inventory_events where inventory_id = any(g))
     or exists (select 1 from public.inventory_transactions where inventory_id = any(g)) then
    raise exception 'M1: the create path wrote a row outside menu_price_versions';
  end if;

  -- What the house did after the sheet:
  update public.restaurant_inventory set last_counted_at = now() where id = g[2];      -- counted
  update public.restaurant_inventory set stock_live = 3 where id = g[3];               -- stock
  perform public.set_house_menu_price(h_a, g[4], true, 55, false, null, 'manual', who,
                                      null, 'menu price', null, null, null);           -- price moved
  insert into public.pos_item_mappings (restaurant_id, source, external_item_id, item_name, inventory_id)
    values (h_a, 'simpos', 'till-5', 'Sheet wine 5', g[5]);                           -- FK reference
  insert into public.inventory_events (restaurant_id, inventory_id, event_type, idempotency_key)
    values (h_a, g[6], 'note', 'r115-loose-6');                                        -- loose reference (no FK)
  -- g[1] and g[7] are untouched.

  -- A good of the same house NOT made by this sheet.
  insert into public.master_wine_library (wine_id, name, primary_type) values ('r115-x', 'Kept wine', 'wine') returning id into other;
  insert into public.restaurant_inventory (restaurant_id, master_wine_id, stock_live, threshold_min, is_active, wine_name)
    values (h_a, other, 0, 2, true, 'Kept wine') returning id into other;

  -- T1: another house cannot take it back, and nothing moves.
  begin
    perform public.take_back_goods_import(imp, h_b, who);
    raise exception 'T1: another house took the sheet back';
  exception when sqlstate 'P0002' then null;
  end;
  if (select count(*) from public.restaurant_inventory where import_id = imp) <> 7 then
    raise exception 'T1: a refused take-back removed goods';
  end if;

  -- T2: the take-back.
  out := public.take_back_goods_import(imp, h_a, who);
  if jsonb_array_length(out -> 'removed') <> 2 then
    raise exception 'T2: expected 2 removed, got %', out;
  end if;
  if not (out -> 'removed') @> jsonb_build_array(jsonb_build_object('id', g[1], 'name', 'Sheet wine 1'))
     or not (out -> 'removed') @> jsonb_build_array(jsonb_build_object('id', g[7])) then
    raise exception 'T2: the untouched goods were not the ones removed: %', out;
  end if;
  kept := out -> 'kept';
  if jsonb_array_length(kept) <> 5
     or not kept @> jsonb_build_array(jsonb_build_object('id', g[2], 'why', 'counted'))
     or not kept @> jsonb_build_array(jsonb_build_object('id', g[3], 'why', 'stock'))
     or not kept @> jsonb_build_array(jsonb_build_object('id', g[4], 'why', 'on the menu'))
     or not kept @> jsonb_build_array(jsonb_build_object('id', g[5], 'why', 'pos_item_mappings'))
     or not kept @> jsonb_build_array(jsonb_build_object('id', g[6], 'why', 'inventory_events')) then
    raise exception 'T2: kept goods or reasons wrong: %', kept;
  end if;
  -- T3: removed for real (hard delete), with their create-time price rows; the
  -- kept goods, the other good and every library wine are still there.
  if exists (select 1 from public.restaurant_inventory where id in (g[1], g[7])) then
    raise exception 'T3: a removed good is still on the list';
  end if;
  if exists (select 1 from public.menu_price_versions where inventory_id in (g[1], g[7])) then
    raise exception 'T3: a removed good left price rows behind';
  end if;
  if (select count(*) from public.restaurant_inventory where id = any(g[2:6]) or id = other) <> 6 then
    raise exception 'T3: a kept good or a good not from the sheet was removed';
  end if;
  if (select count(*) from public.master_wine_library where id = any(mw)) <> 7 then
    raise exception 'T3: a library wine was removed';
  end if;
  if (select taken_back_by from public.goods_imports where id = imp) is distinct from who
     or (select removed_goods from public.goods_imports where id = imp) is distinct from
        array(select x from unnest(array[g[1], g[7]]) x order by x) then
    raise exception 'T3: the sheet does not say who took it back, or which goods went';
  end if;

  -- T4: a sheet is taken back once.
  begin
    perform public.take_back_goods_import(imp, h_a, who);
    raise exception 'T4: the sheet was taken back twice';
  exception when sqlstate '55000' then null;
  end;

  -- T5: day 8 is refused.
  insert into public.goods_imports (restaurant_id, actor_user_id, file_name, created_at)
    values (h_a, who, 'old.csv', now() - interval '8 days') returning id into imp_old;
  begin
    perform public.take_back_goods_import(imp_old, h_a, who);
    raise exception 'T5: an 8-day-old sheet was taken back';
  exception when sqlstate '55000' then null;
  end;

  -- T6: the same wine can be brought in again after a take-back (createOnly
  -- no longer meets a row for it).
  if exists (select 1 from public.restaurant_inventory where restaurant_id = h_a and master_wine_id = mw[1]) then
    raise exception 'T6: the taken-back wine still blocks a new sheet';
  end if;

  -- T7: a reference added later, under a column name no rule lists, still
  -- keeps the good (the foreign keys are read at run time).
  create table public.r115_later_reference (id uuid primary key default gen_random_uuid(),
    thing uuid references public.restaurant_inventory(id));
  insert into public.goods_imports (restaurant_id, actor_user_id, file_name) values (h_a, who, 'second.csv') returning id into imp;
  insert into public.master_wine_library (wine_id, name, primary_type) values ('r115-later', 'Later wine', 'wine') returning id into other;
  insert into public.restaurant_inventory (restaurant_id, master_wine_id, stock_live, threshold_min, is_active, wine_name, import_id)
    values (h_a, other, 0, 2, true, 'Later wine', imp) returning id into other;
  insert into public.r115_later_reference (thing) values (other);
  out := public.take_back_goods_import(imp, h_a, who);
  if jsonb_array_length(out -> 'removed') <> 0
     or not (out -> 'kept') @> jsonb_build_array(jsonb_build_object('id', other, 'why', 'r115_later_reference')) then
    raise exception 'T7: a later reference did not keep the good: %', out;
  end if;

  if (select taken_back_at from public.goods_imports where id = imp) is not null then
    raise exception 'T7: a sheet from which nothing was removed is marked as taken back';
  end if;
  -- and once the cause is gone the same sheet can be taken back.
  delete from public.r115_later_reference;
  out := public.take_back_goods_import(imp, h_a, who);
  if jsonb_array_length(out -> 'removed') <> 1 then
    raise exception 'T7: the sheet could not be taken back once nothing used its good: %', out;
  end if;

  -- T8: nine goods, each met by a link with no foreign key or by a row only
  -- the system writes. `w` is why it stays, or 'gone'.
  insert into public.goods_imports (restaurant_id, actor_user_id, file_name) values (h_a, who, 'third.csv') returning id into imp;
  g := '{}';
  for i in 1..9 loop
    insert into public.master_wine_library (wine_id, name, primary_type)
      values ('r115-t8-' || i, 'T8 wine ' || i, 'wine') returning id into other;
    insert into public.restaurant_inventory (restaurant_id, master_wine_id, stock_live, threshold_min, is_active, wine_name, import_id)
      values (h_a, other, 0, 2, true, 'T8 wine ' || i, imp) returning id into other;
    g := g || other;
  end loop;
  -- 1: the low-stock sweep noted it.
  insert into public.inventory_alert_state (inventory_id, restaurant_id) values (g[1], h_a);
  -- 2: a menu line is made of it.
  insert into public.restaurant_menus (restaurant_id, name) values (h_a, 'T8 menu') returning id into other;
  insert into public.menu_items (menu_id, restaurant_id, name, inventory_item_id) values (other, h_a, 'T8 line', g[2]);
  -- 3: put in a storage zone (a text column called wine_id).
  insert into public.storage_locations (restaurant_id, name, capacity_bottles) values (h_a, 'T8 rack', 12) returning id into other;
  insert into public.wine_location_mappings (restaurant_id, location_id, wine_id) values (h_a, other, g[3]::text);
  -- 4: linked to a till item on its own row.
  update public.restaurant_inventory set toast_item_guid = 'toast-t8' where id = g[4];
  -- 5-7: the till matcher's guess is waiting, refused, applied.
  insert into public.pos_catalog_match_proposals (restaurant_id, source, external_item_id, item_name, candidate_inventory_id, match_method, status)
    values (h_a, 'simpos', 't8-5', 'T8 5', g[5], 'trigram', 'pending'), (h_a, 'simpos', 't8-6', 'T8 6', g[6], 'trigram', 'rejected'),
           (h_a, 'simpos', 't8-7', 'T8 7', g[7], 'trigram', 'auto_applied');
  -- 8: the sweep noted it AND a line uses it. 9: nothing.
  insert into public.inventory_alert_state (inventory_id, restaurant_id) values (g[8], h_a);
  insert into public.menu_items (menu_id, restaurant_id, name, inventory_item_id)
    select m.id, h_a, 'T8 line 8', g[8] from public.restaurant_menus m where m.name = 'T8 menu' and m.restaurant_id = h_a;

  out := public.take_back_goods_import(imp, h_a, who);
  for i in 1..9 loop
    w := (array['gone', 'menu_items', 'wine_location_mappings', 'till', 'gone', 'gone',
                'pos_catalog_match_proposals', 'menu_items', 'gone'])[i];
    select coalesce((select k ->> 'why' from jsonb_array_elements(out -> 'kept') k where k ->> 'id' = g[i]::text),
                    (select 'gone' from jsonb_array_elements(out -> 'removed') k where k ->> 'id' = g[i]::text), 'neither') into r;
    if r is distinct from w then raise exception 'T8: good % expected %, got %', i, w, r; end if;
    if exists (select 1 from public.restaurant_inventory where id = g[i]) <> (w <> 'gone') then
      raise exception 'T8: good % is not where the answer says', i;
    end if;
  end loop;
  if exists (select 1 from public.inventory_alert_state where inventory_id = g[1])
     or not exists (select 1 from public.inventory_alert_state where inventory_id = g[8]) then
    raise exception 'T8: the sweep''s note must go with a removed good and stay with a kept one';
  end if;

  raise notice 'take_back_goods_import: P1-P3 M1 T1-T8 passed';
end $$;

rollback;
