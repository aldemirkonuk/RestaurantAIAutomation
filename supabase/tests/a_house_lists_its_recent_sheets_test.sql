-- recent_goods_imports (migration a_sheet_can_be_taken_back, r115 DD-r114-21):
-- the sheets a house can still find after it left the page. Self-asserting;
-- one transaction, rolled back. Run by .github/workflows/schema-parity.yml.

begin;

do $$
declare
  f text;
  h_a uuid; h_b uuid;
  wine uuid[] := '{}';
  id_ uuid;
  fresh uuid; taken uuid; waiting uuid;
  out jsonb;
begin
  -- L1: the gateway's role only.
  foreach f in array array['public.recent_goods_imports(uuid)', 'public.goods_reference_columns()'] loop
    if has_function_privilege('anon', f, 'EXECUTE') or has_function_privilege('authenticated', f, 'EXECUTE') then
      raise exception 'L1: a browser role can execute %', f;
    end if;
  end loop;
  if not has_function_privilege('service_role', 'public.recent_goods_imports(uuid)', 'EXECUTE') then
    raise exception 'L1: service_role cannot execute recent_goods_imports';
  end if;

  insert into public.restaurants (name, slug) values ('List house', 'r115-list-house') returning id into h_a;
  insert into public.restaurants (name, slug) values ('Other list house', 'r115-other-list-house') returning id into h_b;
  for i in 1..7 loop
    insert into public.master_wine_library (wine_id, name, primary_type)
      values ('r115-list-' || i, 'List wine ' || i, 'wine') returning id into id_;
    wine := wine || id_;
  end loop;

  insert into public.goods_imports (restaurant_id, file_name) values (h_a, 'fresh.csv') returning id into fresh;
  insert into public.goods_imports (restaurant_id, file_name, created_at)
    values (h_a, 'taken.csv', now() - interval '1 day') returning id into taken;
  insert into public.goods_imports (restaurant_id, file_name, created_at)
    values (h_a, 'waiting.csv', now() - interval '6 days') returning id into waiting;
  -- two the list must not offer: one made nothing, one is 8 days old.
  insert into public.goods_imports (restaurant_id, file_name) values (h_a, 'empty.csv');
  insert into public.goods_imports (restaurant_id, file_name, created_at)
    values (h_a, 'old.csv', now() - interval '8 days') returning id into id_;
  insert into public.restaurant_inventory (restaurant_id, master_wine_id, stock_live, threshold_min, is_active, wine_name, import_id, created_at)
    select h_a, wine[n], 0, 2, true, 'L ' || n,
           case when n = 1 then fresh when n = 2 then taken when n = 7 then id_ else waiting end,
           now() - interval '1 day'
      from generate_series(1, 7) n;

  -- L2: newest first, the house's own, seven days, none that made nothing.
  out := public.recent_goods_imports(h_a);
  if (select jsonb_agg(k -> 'fileName') from jsonb_array_elements(out) k) is distinct from '["fresh.csv", "taken.csv", "waiting.csv"]'::jsonb then
    raise exception 'L2: wrong sheets: %', out;
  end if;
  if public.recent_goods_imports(h_b) <> '[]'::jsonb then
    raise exception 'L2: another house sees this house''s sheets';
  end if;

  -- L3: what is left of a sheet, three names, and that it can be taken back.
  if jsonb_array_length(out -> 2 -> 'names') <> 3 or (out -> 2 ->> 'goods')::int <> 4 or (out -> 2 ->> 'removed')::int <> 0
     or out -> 2 ->> 'takenBackAt' is not null or not (out -> 2 ->> 'open')::boolean then
    raise exception 'L3: the waiting sheet is not described right: %', out -> 2;
  end if;

  -- L4: taken back, it stays on the list, says what went, and is not offered.
  perform public.take_back_goods_import(taken, h_a, null);
  out := (select k from jsonb_array_elements(public.recent_goods_imports(h_a)) k where k ->> 'id' = taken::text);
  if out ->> 'takenBackAt' is null or (out ->> 'removed')::int <> 1 or (out ->> 'goods')::int <> 0 or (out ->> 'open')::boolean then
    raise exception 'L4: the taken-back sheet is not described right: %', out;
  end if;

  -- L5: goods the gateway was still adding then: the sheet is offered again,
  -- they can be taken back too, and the first ones stay recorded.
  insert into public.restaurant_inventory (restaurant_id, master_wine_id, stock_live, threshold_min, is_active, wine_name, import_id, created_at)
    values (h_a, wine[2], 0, 2, true, 'L late', taken, now() + interval '1 second') returning id into id_;
  if not (select (k ->> 'open')::boolean from jsonb_array_elements(public.recent_goods_imports(h_a)) k where k ->> 'id' = taken::text) then
    raise exception 'L5: a sheet whose goods arrived late is not offered';
  end if;
  out := public.take_back_goods_import(taken, h_a, null);
  if (out -> 'removed') <> jsonb_build_array(jsonb_build_object('id', id_, 'name', 'L late'))
     or (select cardinality(removed_goods) from public.goods_imports where id = taken) <> 2 then
    raise exception 'L5: the late good did not go, or the first one is forgotten: %', out;
  end if;

  raise notice 'recent_goods_imports: L1-L5 passed';
end $$;

rollback;
