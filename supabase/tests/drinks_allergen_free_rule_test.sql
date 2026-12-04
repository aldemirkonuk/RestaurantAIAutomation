-- r111 drinks-r111-3 (DD-r110-41, #922): the free-of-allergens rule on the real item_allergens table.
--
-- Seeds one drink whose every good states all 14 free (Gin, Tonic) and one with a partial read (Gin, Lemon juice
-- stating 3), runs the gateway's own read (recipes.service whatIsIn / dishes.service: restaurant_id filter, then
-- inventory_id IN), and asserts what the read gives: free only when every line states all 14 free. Another house's
-- statements never reach the read, and the table refuses a key outside the 14 and a row across houses.
-- Self-asserting; FAILS without #922's migration (no item_allergens). One transaction, rolled back.

begin;

insert into public.restaurants (id, name, slug) values
  ('d1110000-0000-4000-8000-000000000001', 'Allergen bar A', 'allergen-bar-a-test'),
  ('d1110000-0000-4000-8000-000000000002', 'Allergen bar B', 'allergen-bar-b-test');
insert into public.users (user_id, email, name, restaurant_id, role) values
  ('d1110000-0000-4000-8000-0000000000a1', 'allergen-a@x.test', 'Deniz', 'd1110000-0000-4000-8000-000000000001', 'manager'),
  ('d1110000-0000-4000-8000-0000000000b1', 'allergen-b@x.test', 'Ece', 'd1110000-0000-4000-8000-000000000002', 'manager');
insert into public.restaurant_inventory (id, restaurant_id, kind, uom, display_name, identity_provenance) values
  ('d1110000-0000-4000-8000-0000000000c1', 'd1110000-0000-4000-8000-000000000001', 'spirit', 'bottle', 'Gin', 'house_declared'),
  ('d1110000-0000-4000-8000-0000000000c2', 'd1110000-0000-4000-8000-000000000001', 'spirit', 'bottle', 'Tonic', 'house_declared'),
  ('d1110000-0000-4000-8000-0000000000c3', 'd1110000-0000-4000-8000-000000000001', 'food', 'g', 'Lemon juice', 'house_declared'),
  ('d1110000-0000-4000-8000-0000000000d1', 'd1110000-0000-4000-8000-000000000002', 'spirit', 'bottle', 'B gin', 'house_declared'),
  ('d1110000-0000-4000-8000-0000000000d2', 'd1110000-0000-4000-8000-000000000002', 'spirit', 'bottle', 'B vodka, nothing stated', 'house_declared');

-- The statements, through the real write path.
do $$
declare
  all_free jsonb := (select jsonb_agg(jsonb_build_object('allergen', a, 'status', 'free'))
    from unnest(array['gluten','crustaceans','eggs','fish','peanuts','soy','milk','tree_nuts','celery','mustard','sesame','sulphites','lupin','molluscs']) a);
  all_in jsonb := (select jsonb_agg(jsonb_build_object('allergen', a, 'status', 'contains'))
    from unnest(array['gluten','crustaceans','eggs','fish','peanuts','soy','milk','tree_nuts','celery','mustard','sesame','sulphites','lupin','molluscs']) a);
  fig jsonb := '{"basis":"100ml","energy_from_abv":false,"source":"house"}'::jsonb;
begin
  perform public.save_item_nutrition('d1110000-0000-4000-8000-000000000001', 'd1110000-0000-4000-8000-0000000000c1',
    'd1110000-0000-4000-8000-0000000000a1', 'Deniz', fig, all_free);
  perform public.save_item_nutrition('d1110000-0000-4000-8000-000000000001', 'd1110000-0000-4000-8000-0000000000c2',
    'd1110000-0000-4000-8000-0000000000a1', 'Deniz', fig, all_free);
  perform public.save_item_nutrition('d1110000-0000-4000-8000-000000000001', 'd1110000-0000-4000-8000-0000000000c3',
    'd1110000-0000-4000-8000-0000000000a1', 'Deniz', '{"basis":"100g","energy_from_abv":false,"source":"house"}'::jsonb,
    '[{"allergen":"gluten","status":"free"},{"allergen":"milk","status":"free"},{"allergen":"eggs","status":"free"}]'::jsonb);
  perform public.save_item_nutrition('d1110000-0000-4000-8000-000000000002', 'd1110000-0000-4000-8000-0000000000d1',
    'd1110000-0000-4000-8000-0000000000b1', 'Ece', fig, all_in);
end $$;

-- The gateway's read, as a view of this transaction: house A's filter, asking for A's goods AND B's.
create temp view gw_read as
  select inventory_id, allergen, status from public.item_allergens
   where restaurant_id = 'd1110000-0000-4000-8000-000000000001'
     and inventory_id in ('d1110000-0000-4000-8000-0000000000c1', 'd1110000-0000-4000-8000-0000000000c2',
                          'd1110000-0000-4000-8000-0000000000c3', 'd1110000-0000-4000-8000-0000000000d1');

-- A drink is free iff every line's good states all 14, each 'free' (dishes.service rowAllergens + allergenRule).
create temp view drink_free as
  with drink(name, inventory_id) as (values
    ('free drink', 'd1110000-0000-4000-8000-0000000000c1'::uuid), ('free drink', 'd1110000-0000-4000-8000-0000000000c2'::uuid),
    ('partial drink', 'd1110000-0000-4000-8000-0000000000c1'::uuid), ('partial drink', 'd1110000-0000-4000-8000-0000000000c3'::uuid)),
  per_line as (
    select d.name, d.inventory_id, count(r.*) filter (where r.status = 'free') as free_n, count(r.*) as stated_n
      from drink d left join gw_read r on r.inventory_id = d.inventory_id
     group by d.name, d.inventory_id)
  select name, bool_and(free_n = 14 and stated_n = 14) as free from per_line group by name;

-- T1 the read gives 14 free for Gin and Tonic, 3 for the lemon, and nothing of house B.
do $$
begin
  assert (select count(*) from gw_read where inventory_id = 'd1110000-0000-4000-8000-0000000000c1' and status = 'free') = 14, 'T1 FAIL Gin is not 14 free';
  assert (select count(*) from gw_read where inventory_id = 'd1110000-0000-4000-8000-0000000000c2' and status = 'free') = 14, 'T1 FAIL Tonic is not 14 free';
  assert (select count(*) from gw_read where inventory_id = 'd1110000-0000-4000-8000-0000000000c3') = 3, 'T1 FAIL the lemon is not a partial read of 3';
  assert not exists (select 1 from gw_read where inventory_id = 'd1110000-0000-4000-8000-0000000000d1'), 'T1 FAIL house B''s statements reached house A''s read';
  assert (select count(*) from public.item_allergens where inventory_id = 'd1110000-0000-4000-8000-0000000000d1') = 14, 'T1 FAIL house B was not seeded';
end $$;

-- T2 free only for the drink whose every line states all 14 free; the partial read is never free.
do $$
begin
  assert (select free from drink_free where name = 'free drink'), 'T2 FAIL the all-free drink is not free';
  assert not (select free from drink_free where name = 'partial drink'), 'T2 FAIL a partial read printed free';
end $$;

-- T3 the table refuses a key outside the 14 and a status outside three.
do $$
begin
  begin
    insert into public.item_allergens (restaurant_id, inventory_id, allergen, status, stated_by, stated_by_name, stated_at)
    values ('d1110000-0000-4000-8000-000000000001', 'd1110000-0000-4000-8000-0000000000c3', 'nuts', 'free',
            'd1110000-0000-4000-8000-0000000000a1', 'Deniz', now());
    raise exception 'T3 FAIL a key outside the 14 was stored';
  exception when check_violation then null;
  end;
  begin
    insert into public.item_allergens (restaurant_id, inventory_id, allergen, status, stated_by, stated_by_name, stated_at)
    values ('d1110000-0000-4000-8000-000000000001', 'd1110000-0000-4000-8000-0000000000c3', 'fish', 'none',
            'd1110000-0000-4000-8000-0000000000a1', 'Deniz', now());
    raise exception 'T3 FAIL a status outside three was stored';
  exception when check_violation then null;
  end;
end $$;

-- T4 the house trigger refuses house A's statement about house B's good (one with nothing stated, so no other
-- constraint can be what refuses it).
do $$
declare
  stored boolean := true;
begin
  begin
    insert into public.item_allergens (restaurant_id, inventory_id, allergen, status, stated_by, stated_by_name, stated_at)
    values ('d1110000-0000-4000-8000-000000000001', 'd1110000-0000-4000-8000-0000000000d2', 'fish', 'free',
            'd1110000-0000-4000-8000-0000000000a1', 'Deniz', now());
  exception when insufficient_privilege then
    stored := false;
  end;
  assert not stored, 'T4 FAIL a row across houses was stored';
end $$;

rollback;
