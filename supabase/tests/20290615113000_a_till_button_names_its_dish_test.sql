-- A till button names its dish (ADR 0412; migration
-- 20290615113000_a_till_button_names_its_dish.sql).
--
-- Run against a database built from supabase/migrations. Everything it writes
-- is inside one transaction that is ROLLED BACK at the end. It prints one row
-- per test: id, ok, detail, and raises if any is false. Without the migration
-- the first insert naming dish_id errors (no such column), which is the control.

begin;

create temp table _t (id text primary key, ok boolean, detail text) on commit drop;
create temp table _fx (k text primary key, v uuid) on commit drop;

do $$
declare a uuid; b uuid; u uuid := gen_random_uuid(); d uuid; d2 uuid; db uuid; c uuid := gen_random_uuid(); m uuid;
        flour uuid := gen_random_uuid();
begin
  insert into public.restaurants (name, slug) values ('House A', 'house-a-' || u) returning id into a;
  insert into public.restaurants (name, slug) values ('House B', 'house-b-' || u) returning id into b;
  insert into public.dishes (restaurant_id, name) values (a, 'Lemon tart') returning id into d;
  insert into public.dishes (restaurant_id, name) values (a, 'Soup of the day') returning id into d2;
  insert into public.dishes (restaurant_id, name) values (b, 'Their tart') returning id into db;
  insert into public.cocktails (id, restaurant_id, name) values (c, a, 'Negroni');
  insert into public.restaurant_inventory (id, restaurant_id, kind, uom, display_name, identity_provenance)
    values (flour, a, 'food', 'g', 'Flour', 'house_declared');
  insert into public.inventory_lots (restaurant_id, inventory_id, qty, open_bottle_ml, received_at)
    values (a, flour, 1000, 0, now() - interval '2 days');
  insert into public.pos_item_mappings (restaurant_id, source, external_item_id, item_name, dish_id)
    values (a, '*', 'tart-1', 'Lemon tart', d) returning id into m;
  insert into _fx values ('a', a), ('b', b), ('d', d), ('d2', d2), ('db', db), ('c', c), ('m', m), ('flour', flour);
end $$;

create or replace function pg_temp.fx(k text) returns uuid language sql as $$ select v from _fx where _fx.k = fx.k $$;

-- T1: a button that names a dish keeps it, and names nothing else.
insert into _t
select 'T1', dish_id = pg_temp.fx('d') and inventory_id is null and cocktail_id is null, 'dish link stored'
  from public.pos_item_mappings where id = pg_temp.fx('m');

-- T2/T3: a dish and a drink recipe, or a dish and a shelf item, would draw one
-- sale twice. Random ids: the row CHECK fires before any foreign key, so a
-- foreign key refusing it instead means the one-thing check is missing.
do $$ begin
  begin
    update public.pos_item_mappings set cocktail_id = gen_random_uuid() where id = pg_temp.fx('m');
    insert into _t values ('T2', false, 'a dish and a drink recipe were accepted');
  exception
    when check_violation then insert into _t values ('T2', true, 'draws_one_thing refused dish + recipe');
    when foreign_key_violation then insert into _t values ('T2', false, 'only a foreign key refused it');
  end;
  begin
    update public.pos_item_mappings set inventory_id = gen_random_uuid() where id = pg_temp.fx('m');
    insert into _t values ('T3', false, 'a dish and a shelf item were accepted');
  exception
    when check_violation then insert into _t values ('T3', true, 'draws_one_thing refused dish + item');
    when foreign_key_violation then insert into _t values ('T3', false, 'only a foreign key refused it');
  end;
end $$;

-- T4: a dish of another house is refused by the database itself (D2).
do $$ begin
  begin
    update public.pos_item_mappings set dish_id = pg_temp.fx('db') where id = pg_temp.fx('m');
    insert into _t values ('T4', false, 'another house''s dish was accepted');
  exception when foreign_key_violation then
    insert into _t values ('T4', true, 'dish_same_house_fkey refused it');
  end;
end $$;

-- T5: a made-up dish id is refused.
do $$ begin
  begin
    update public.pos_item_mappings set dish_id = gen_random_uuid() where id = pg_temp.fx('m');
    insert into _t values ('T5', false, 'a made-up dish id was accepted');
  exception when foreign_key_violation then
    insert into _t values ('T5', true, 'dishes fk refused it');
  end;
end $$;

-- T6: a dish deleted for good leaves its button naming nothing, in its house (D3).
do $$ declare m2 uuid; begin
  insert into public.pos_item_mappings (restaurant_id, source, external_item_id, item_name, dish_id)
    values (pg_temp.fx('a'), '*', 'soup-1', 'Soup of the day', pg_temp.fx('d2')) returning id into m2;
  delete from public.dishes where id = pg_temp.fx('d2');
  insert into _t select 'T6', dish_id is null and restaurant_id = pg_temp.fx('a'), 'set null (dish_id) only'
    from public.pos_item_mappings where id = m2;
end $$;

-- T7: the drinks' writer books a dish's draw with no cocktail named, and its
-- void gives the same grams back (no new SQL for the draw, ADR 0412).
do $$ declare r jsonb; v jsonb; ver uuid := gen_random_uuid(); before bigint; mid bigint; after bigint; begin
  select coalesce(sum(qty), 0) into before from public.inventory_lots where inventory_id = pg_temp.fx('flour') and stock_state = 'live';
  r := public.record_recipe_draw(pg_temp.fx('a'), 'tart-sale-1', ver, null,
         jsonb_build_array(jsonb_build_object('inventory_id', pg_temp.fx('flour'), 'via', 'book',
           'base_unit', 'mg', 'base_per_unit', '1000', 'exact_micro', (125000::bigint * 1000000)::text)),
         now() - interval '1 hour', null);
  select coalesce(sum(qty), 0) into mid from public.inventory_lots where inventory_id = pg_temp.fx('flour') and stock_state = 'live';
  v := public.reverse_recipe_draw(pg_temp.fx('a'), 'tart-sale-1', now());
  select coalesce(sum(qty), 0) into after from public.inventory_lots where inventory_id = pg_temp.fx('flour') and stock_state = 'live';
  insert into _t select 'T7',
    r ->> 'status' = 'booked' and v ->> 'status' = 'returned'
    and before = 1000 and mid = 875 and after = 1000
    and exists (select 1 from public.recipe_draws rd
                 where rd.sale_key = 'tart-sale-1' and rd.version_id = ver and rd.cocktail_id is null),
    format('status %s/%s, grams %s -> %s -> %s', r ->> 'status', v ->> 'status', before, mid, after);
end $$;

select id, ok, detail from _t order by id;

do $$ begin
  if exists (select 1 from _t where not ok) or (select count(*) from _t) <> 7 then
    raise exception 'dish link test failed: %', (select string_agg(id || ' ' || detail, '; ') from _t where not ok);
  end if;
end $$;

rollback;
