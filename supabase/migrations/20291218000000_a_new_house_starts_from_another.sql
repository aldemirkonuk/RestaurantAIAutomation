-- onboarding-r113-4 (DD-r112-26): open the next house from this one.
--
-- start_house_from(p_target, p_source, p_actor) copies, in ONE transaction,
-- what a second house of the same owner would otherwise retype: the goods, the
-- current menus and their lines, and the vendor links. It never copies stock,
-- lots, costs, counts, orders, people, shelves, till ids or a confirmed pour:
-- those are facts about the other house's room, not this one's.
--
-- The gateway decides WHO may (org owner of the target, owner/manager of the
-- source, same organisation). This function refuses anything that is not two
-- houses of one organisation, and a target that already holds goods or menus.
--
-- Pars are NOT copied (threshold_min 0, par_stated_at NULL). A par is a
-- statement about a house's own sales; firstCount.ts parIsUnchosen treats any
-- par other than the system's 3/6 as chosen, so a copied 12 would draft the new
-- house's first orders from the other house's volume.
--
-- Prices: menu-line prices are copied only when both houses keep the same
-- money (restaurants.currency, equal and set on both). A good's house price is
-- never copied: it has one writer, by a person (ADR 0193).
--
-- A menu line's good is the NEW house's copy of the line's good, or NULL when
-- that good was not copied (never the source house's id, ADR 0141).
CREATE OR REPLACE FUNCTION public.start_house_from(p_target uuid, p_source uuid, p_actor uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  t_org uuid;
  s_org uuid;
  t_money text;
  s_money text;
  same_money boolean;
  goods_map jsonb := '{}'::jsonb;
  menu_map jsonb := '{}'::jsonb;
  rec record;
  new_id uuid;
  n_goods integer := 0;
  n_menus integer := 0;
  n_lines integer := 0;
  n_unlinked integer := 0;
  n_vendors integer := 0;
BEGIN
  IF p_target IS NULL OR p_source IS NULL OR p_actor IS NULL OR p_target = p_source THEN
    RAISE EXCEPTION 'start_house_from: two different houses and an actor are needed' USING ERRCODE = 'P0400';
  END IF;

  -- Two starts of the same house wait for each other here.
  SELECT organization_id, upper(btrim(currency)) INTO t_org, t_money
  FROM public.restaurants WHERE id = p_target FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'start_house_from: the new house does not exist' USING ERRCODE = 'P0404';
  END IF;
  SELECT organization_id, upper(btrim(currency)) INTO s_org, s_money
  FROM public.restaurants WHERE id = p_source;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'start_house_from: the house to start from does not exist' USING ERRCODE = 'P0404';
  END IF;
  IF t_org IS NULL OR s_org IS NULL OR t_org <> s_org THEN
    RAISE EXCEPTION 'start_house_from: the two houses are not in one organisation' USING ERRCODE = 'P0403';
  END IF;

  IF EXISTS (SELECT 1 FROM public.restaurant_inventory WHERE restaurant_id = p_target)
     OR EXISTS (SELECT 1 FROM public.restaurant_menus WHERE restaurant_id = p_target) THEN
    RAISE EXCEPTION 'start_house_from: the new house already has goods or a menu' USING ERRCODE = 'P0409';
  END IF;

  same_money := t_money IS NOT NULL AND s_money IS NOT NULL AND t_money ~ '^[A-Z]{3}$' AND t_money = s_money;

  -- Goods: the kept (active, not deleted) ones, as goods, with nothing on hand.
  FOR rec IN
    SELECT * FROM public.restaurant_inventory
    WHERE restaurant_id = p_source AND is_active IS TRUE AND deleted_at IS NULL
    ORDER BY created_at, id
  LOOP
    INSERT INTO public.restaurant_inventory (
      restaurant_id, master_wine_id, beverage_id, identity_id, identity_provenance,
      kind, uom, display_name, wine_name, provider_id,
      bottle_size_ml, pour_size_ml, sale_type, unit_type, piece_grams, ml_grams,
      stock_live, threshold_min, threshold_max, par_stated_at, is_active
    ) VALUES (
      p_target, rec.master_wine_id, rec.beverage_id, rec.identity_id, rec.identity_provenance,
      rec.kind, rec.uom, rec.display_name, rec.wine_name, rec.provider_id,
      rec.bottle_size_ml, rec.pour_size_ml, rec.sale_type, rec.unit_type, rec.piece_grams, rec.ml_grams,
      0, 0, rec.threshold_max, NULL, true
    )
    RETURNING id INTO new_id;
    goods_map := goods_map || jsonb_build_object(rec.id::text, new_id);
    n_goods := n_goods + 1;
  END LOOP;

  -- The current menus (a house may keep one per kind), made current by the actor.
  FOR rec IN
    SELECT * FROM public.restaurant_menus
    WHERE restaurant_id = p_source AND status = 'active'
    ORDER BY created_at, id
  LOOP
    INSERT INTO public.restaurant_menus (
      restaurant_id, name, season, year, menu_type, status, cadence,
      source_method, read_state, made_current_by, made_current_at
    ) VALUES (
      p_target, rec.name, rec.season, rec.year, rec.menu_type, 'active', rec.cadence,
      'manual', 'done', p_actor, now()
    )
    RETURNING id INTO new_id;
    menu_map := menu_map || jsonb_build_object(rec.id::text, new_id);
    n_menus := n_menus + 1;
  END LOOP;

  -- Their lines, as printed; the good remapped to this house's copy or none.
  FOR rec IN
    SELECT mi.* FROM public.menu_items mi
    WHERE mi.restaurant_id = p_source
      AND mi.status <> 'discarded'
      AND menu_map ? mi.menu_id::text
    ORDER BY mi.menu_id, mi.line_no NULLS LAST, mi.created_at, mi.id
  LOOP
    INSERT INTO public.menu_items (
      menu_id, restaurant_id, name, producer, category, by_glass_price, bottle_price,
      vintage, region, country, grape_variety, wine_library_id, inventory_item_id,
      source, status, line_no, description, printed_marks, printed_sizes, printed_page,
      printed_name_alt, printed_options
    ) VALUES (
      (menu_map ->> rec.menu_id::text)::uuid, p_target, rec.name, rec.producer, rec.category,
      CASE WHEN same_money THEN rec.by_glass_price END,
      CASE WHEN same_money THEN rec.bottle_price END,
      rec.vintage, rec.region, rec.country, rec.grape_variety, rec.wine_library_id,
      CASE WHEN rec.inventory_item_id IS NULL THEN NULL
           ELSE (goods_map ->> rec.inventory_item_id::text)::uuid END,
      'manual', rec.status, rec.line_no, rec.description, rec.printed_marks, rec.printed_sizes, rec.printed_page,
      rec.printed_name_alt, rec.printed_options
    );
    n_lines := n_lines + 1;
    IF rec.inventory_item_id IS NOT NULL AND NOT goods_map ? rec.inventory_item_id::text THEN
      n_unlinked := n_unlinked + 1;
    END IF;
  END LOOP;

  -- The vendor links (the vendor row itself is shared); no history comes along.
  INSERT INTO public.restaurant_providers (
    restaurant_id, provider_id, tier, wine_categories, custom_lead_time_days, custom_minimum_order, is_active
  )
  SELECT p_target, rp.provider_id, rp.tier, rp.wine_categories, rp.custom_lead_time_days, rp.custom_minimum_order, true
  FROM public.restaurant_providers rp
  WHERE rp.restaurant_id = p_source AND rp.is_active IS TRUE
  ON CONFLICT (restaurant_id, provider_id) DO NOTHING;
  GET DIAGNOSTICS n_vendors = ROW_COUNT;

  RETURN jsonb_build_object(
    'goods', n_goods,
    'menus', n_menus,
    'menuLines', n_lines,
    'linesWithoutGood', n_unlinked,
    'vendors', n_vendors,
    'pricesCopied', same_money,
    'pricesLeftUnset', NOT same_money
  );
END;
$$;

COMMENT ON FUNCTION public.start_house_from(uuid, uuid, uuid) IS
  'onboarding-r113-4: a new house starts from another of its organisation: goods (no stock, lots, costs, counts, pars), current menus and lines (prices only in the same money), vendor links. 409 (P0409) when the new house already has goods or a menu. Service role only; the gateway checks who.';

REVOKE ALL ON FUNCTION public.start_house_from(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.start_house_from(uuid, uuid, uuid) TO service_role;
