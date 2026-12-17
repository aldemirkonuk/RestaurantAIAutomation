-- A till button can name the dish it sells, and a sale of it draws the dish's
-- foods (ADR 0412; DD-r102-31 / DD-r103-18, re-filed DD-r105-22).
--
-- 20271015100000 let a button name a drink recipe (cocktail_id); the recipe
-- draw (20271020100000..120000) books it. A dish has had a recipe since
-- 20270803100000 (recipe_versions.dish_id, recipe_current_dish), but no
-- button could say "this is the Lemon tart", so every food a dish uses moved
-- only when someone counted it.
--
-- This adds the link. The draw itself needs no new SQL: record_recipe_draw
-- and reverse_recipe_draw take any recipe version of the house (p_cocktail_id
-- is NULL for a dish, as the column has allowed since 20271020100000).
--
--   D1 A button names AT MOST ONE thing it draws: a shelf item, a drink
--      recipe or a dish. Never two, so one sale is never booked twice.
--   D2 The dish is of the SAME HOUSE as the button. Unlike cocktail_id (a
--      plain FK; the writer checks the house), dishes has a
--      (id, restaurant_id) key, so the database says it too.
--   D3 A dish removed for good leaves its button naming nothing (queued by
--      the till path as any unmapped line), never a sale pointed at a dish
--      that is gone. A soft-removed dish (deleted_at) is refused by the
--      writer and queued by the reader.
--
-- Version: past every migration on main and every remote ref at writing
-- (newest seen: 20290601120000). Renamed 2026-12-17 from 20290615113000 so it
-- sorts after main's newest (20291219110100); production applies in name order.

alter table public.pos_item_mappings
  add column if not exists dish_id uuid null;

alter table public.pos_item_mappings
  add constraint pos_item_mappings_dish_same_house_fkey
    foreign key (dish_id, restaurant_id)
    references public.dishes (id, restaurant_id)
    on delete set null (dish_id);

alter table public.pos_item_mappings
  drop constraint pos_item_mappings_draws_one_thing;

alter table public.pos_item_mappings
  add constraint pos_item_mappings_draws_one_thing
    check (num_nonnulls(inventory_id, cocktail_id, dish_id) <= 1);

create index if not exists idx_pos_item_mappings_dish
  on public.pos_item_mappings (dish_id)
  where dish_id is not null;

comment on column public.pos_item_mappings.dish_id is
  'The house''s dish this till button sells (dishes.id, same house by the composite FK), or NULL. At most one of inventory_id, cocktail_id and dish_id is set (pos_item_mappings_draws_one_thing). Written only by PosHubService.upsertItemMapping, which also refuses a removed dish. A closed sale of it draws the dish''s current recipe through record_recipe_draw (ADR 0412).';
