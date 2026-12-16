-- onboarding-r113-4: start_house_from, executed on fixtures and rolled back.
-- Privilege reads only (the local .106 image crashes on an EXECUTE denial).
--   S1 goods copied as goods: no stock, no par, no stamp, no shelf, no pour confirmation
--   S2 no lots, counts or orders reach the new house
--   S3 the current menu and its non-discarded lines; a line's good is the NEW copy,
--      or NULL when that good was not copied (never the source's id)
--   S4 prices only in the same money; in other money the lines carry none
--   S5 vendor links copied once, without history
--   S6 a house with goods or a menu is refused (P0409); other organisation P0403
--   S7 SECURITY DEFINER, EXECUTE for service_role only
begin;

insert into public.organizations (id, name) values
  ('0a000000-0000-0000-0000-000000000001', 'SYNTHETIC Org'),
  ('0a000000-0000-0000-0000-000000000002', 'SYNTHETIC Other Org');
insert into public.users (user_id, email, name) values
  ('0b000000-0000-0000-0000-000000000001', 'synthetic-owner@example.invalid', 'SYNTHETIC Owner');
insert into public.restaurants (id, name, slug, organization_id, currency) values
  ('0c000000-0000-0000-0000-000000000001', 'SYNTHETIC Source', 'synthetic-src', '0a000000-0000-0000-0000-000000000001', 'TRY'),
  ('0c000000-0000-0000-0000-000000000002', 'SYNTHETIC New TRY', 'synthetic-new-try', '0a000000-0000-0000-0000-000000000001', 'TRY'),
  ('0c000000-0000-0000-0000-000000000003', 'SYNTHETIC New EUR', 'synthetic-new-eur', '0a000000-0000-0000-0000-000000000001', 'EUR'),
  ('0c000000-0000-0000-0000-000000000004', 'SYNTHETIC Other', 'synthetic-other', '0a000000-0000-0000-0000-000000000002', 'TRY');
insert into public.providers (id, name, primary_contact) values
  ('0d000000-0000-0000-0000-000000000001', 'SYNTHETIC Vendor', '{}'::jsonb);
insert into public.restaurant_providers (restaurant_id, provider_id, tier, orders_placed, total_spent) values
  ('0c000000-0000-0000-0000-000000000001', '0d000000-0000-0000-0000-000000000001', 'primary', 40, 12345);

-- Source goods: Rioja (stock 9, par 12 stated, pour confirmed, priced), Efes, and a removed one.
insert into public.restaurant_inventory (id, restaurant_id, kind, uom, display_name, identity_provenance, wine_name,
  provider_id, stock_live, threshold_min, par_stated_at, bottle_size_ml, pour_size_ml, pour_size_confirmed_by, pour_size_confirmed_at,
  stated_cost, stated_cost_currency, is_active) values
  ('0e000000-0000-0000-0000-000000000001', '0c000000-0000-0000-0000-000000000001', 'wine', 'bottle', 'Rioja', 'house_declared', 'Rioja',
   '0d000000-0000-0000-0000-000000000001', 9, 12, now(), 750, 175, '0b000000-0000-0000-0000-000000000001', now(), 11.5, 'TRY', true),
  ('0e000000-0000-0000-0000-000000000002', '0c000000-0000-0000-0000-000000000001', 'beer', 'bottle', 'Efes', 'house_declared', 'Efes',
   null, 0, 6, null, 500, 150, null, null, null, null, true),
  ('0e000000-0000-0000-0000-000000000003', '0c000000-0000-0000-0000-000000000001', 'wine', 'bottle', 'Gone', 'house_declared', 'Gone',
   null, 0, 3, null, 750, 150, null, null, null, null, false);

insert into public.restaurant_menus (id, restaurant_id, name, status, read_state, made_current_by, made_current_at) values
  ('0f000000-0000-0000-0000-000000000001', '0c000000-0000-0000-0000-000000000001', 'Wine List', 'active', 'done', '0b000000-0000-0000-0000-000000000001', now()),
  ('0f000000-0000-0000-0000-000000000002', '0c000000-0000-0000-0000-000000000001', 'Old List', 'archived', 'done', null, null);
insert into public.menu_items (menu_id, restaurant_id, name, by_glass_price, bottle_price, inventory_item_id, status, line_no) values
  ('0f000000-0000-0000-0000-000000000001', '0c000000-0000-0000-0000-000000000001', 'Rioja', 300, 1400, '0e000000-0000-0000-0000-000000000001', 'approved', 1),
  ('0f000000-0000-0000-0000-000000000001', '0c000000-0000-0000-0000-000000000001', 'Gone', null, 900, '0e000000-0000-0000-0000-000000000003', 'approved', 2),
  ('0f000000-0000-0000-0000-000000000001', '0c000000-0000-0000-0000-000000000001', 'Struck', null, 500, null, 'discarded', 3),
  ('0f000000-0000-0000-0000-000000000002', '0c000000-0000-0000-0000-000000000001', 'Old line', null, 100, null, 'approved', 1);

do $$
declare
  src constant uuid := '0c000000-0000-0000-0000-000000000001';
  try_house constant uuid := '0c000000-0000-0000-0000-000000000002';
  eur_house constant uuid := '0c000000-0000-0000-0000-000000000003';
  other constant uuid := '0c000000-0000-0000-0000-000000000004';
  actor constant uuid := '0b000000-0000-0000-0000-000000000001';
  a jsonb;
  g record;
  line record;
  f constant text := 'public.start_house_from(uuid, uuid, uuid)';
  refused text;
begin
  a := public.start_house_from(try_house, src, actor);
  raise notice 'same money: %', a;
  if a->>'goods' <> '2' or a->>'menus' <> '1' or a->>'menuLines' <> '2' or a->>'linesWithoutGood' <> '1'
     or a->>'vendors' <> '1' or (a->>'pricesCopied')::boolean is not true then
    raise exception 'answer %', a;
  end if;

  -- S1
  select * into g from public.restaurant_inventory where restaurant_id = try_house and display_name = 'Rioja';
  if g.id is null or g.id = '0e000000-0000-0000-0000-000000000001' then raise exception 'S1: Rioja not copied as a new good'; end if;
  if g.stock_live <> 0 or g.threshold_min <> 0 or g.par_stated_at is not null then
    raise exception 'S1: stock % par % stamp %', g.stock_live, g.threshold_min, g.par_stated_at;
  end if;
  if g.pour_size_confirmed_at is not null or g.stated_cost is not null or g.storage_location_id is not null then
    raise exception 'S1: a confirmed pour, a cost or a shelf came along';
  end if;
  if g.provider_id <> '0d000000-0000-0000-0000-000000000001' or g.bottle_size_ml <> 750 or g.kind <> 'wine' then
    raise exception 'S1: the good lost its vendor, size or kind';
  end if;
  if exists (select 1 from public.restaurant_inventory where restaurant_id = try_house and display_name = 'Gone') then
    raise exception 'S1: a removed good was copied';
  end if;

  -- S2
  if exists (select 1 from public.inventory_lots where restaurant_id = try_house)
     or exists (select 1 from public.inventory_transactions t join public.restaurant_inventory i on i.id = t.inventory_id where i.restaurant_id = try_house)
     or exists (select 1 from public.procurement_orders where restaurant_id = try_house) then
    raise exception 'S2: stock, a count or an order reached the new house';
  end if;

  -- S3 + S4
  select * into line from public.menu_items where restaurant_id = try_house and name = 'Rioja';
  if line.inventory_item_id is distinct from g.id then
    raise exception 'S3: the Rioja line points at % not the new good %', line.inventory_item_id, g.id;
  end if;
  if line.bottle_price <> 1400 or line.by_glass_price <> 300 then raise exception 'S4: same-money prices lost'; end if;
  select * into line from public.menu_items where restaurant_id = try_house and name = 'Gone';
  if line.id is null or line.inventory_item_id is not null then
    raise exception 'S3: the Gone line is missing or points at another house''s good: %', line.inventory_item_id;
  end if;
  if exists (select 1 from public.menu_items where restaurant_id = try_house and name in ('Struck', 'Old line')) then
    raise exception 'S3: a discarded or retired line came along';
  end if;
  if not exists (select 1 from public.restaurant_menus where restaurant_id = try_house and status = 'active' and made_current_by = actor) then
    raise exception 'S3: the copied menu is not current, made current by the actor';
  end if;

  -- S5
  if (select orders_placed from public.restaurant_providers where restaurant_id = try_house) <> 0
     or (select total_spent from public.restaurant_providers where restaurant_id = try_house) <> 0 then
    raise exception 'S5: the vendor link brought its history';
  end if;

  -- S4: other money, no prices.
  a := public.start_house_from(eur_house, src, actor);
  if (a->>'pricesCopied')::boolean or not (a->>'pricesLeftUnset')::boolean then raise exception 'S4: answer %', a; end if;
  if exists (select 1 from public.menu_items where restaurant_id = eur_house and (bottle_price is not null or by_glass_price is not null)) then
    raise exception 'S4: a TRY price reached a EUR house';
  end if;

  -- S6
  begin
    perform public.start_house_from(try_house, src, actor);
    raise exception 'S6: a second start was not refused';
  exception when sqlstate 'P0409' then null;
  end;
  begin
    perform public.start_house_from(other, src, actor);
    raise exception 'S6: another organisation was not refused';
  exception when sqlstate 'P0403' then null;
  end;

  -- S7
  if not (select prosecdef from pg_proc where oid = f::regprocedure) then raise exception 'S7: not SECURITY DEFINER'; end if;
  if has_function_privilege('anon', f, 'EXECUTE') or has_function_privilege('authenticated', f, 'EXECUTE') then
    raise exception 'S7: a browser role can execute start_house_from';
  end if;
  if not has_function_privilege('service_role', f, 'EXECUTE') then raise exception 'S7: service_role cannot'; end if;
end $$;

rollback;
