-- menu_items.printed_name_alt (r111 menu-g3). Self-asserting, one
-- transaction, rolled back. FAILS without the migration (no column) and
-- PASSES with it: a line keeps a second printed name of up to 200
-- characters, a 201-character one is refused, and null is the default.
-- Lines are written 'in_review': menu_items_status_check allows only approved,
-- flagged, in_review and discarded (a_menu_line_can_be_discarded), so the
-- first draft's 'pending' made the fixture fail before T1 ran (PGlite, r112).

begin;

insert into public.restaurants (id, name, slug) values
  ('e3330000-0000-4000-8000-000000000001', 'Two-language house', 'two-language-g3');
insert into public.restaurant_menus (id, restaurant_id, name, status) values
  ('e3330000-0000-4000-8000-0000000000a1', 'e3330000-0000-4000-8000-000000000001', 'Menu', 'draft');

do $$
declare
  v_alt text;
  v_denied boolean := false;
begin
  insert into public.menu_items (id, menu_id, restaurant_id, name, printed_name_alt, source, status)
  values ('e3330000-0000-4000-8000-0000000000b1', 'e3330000-0000-4000-8000-0000000000a1',
          'e3330000-0000-4000-8000-000000000001', 'Mercimek çorbası', 'Lentil soup', 'scan', 'in_review');
  select printed_name_alt into v_alt from public.menu_items where id = 'e3330000-0000-4000-8000-0000000000b1';
  if v_alt is distinct from 'Lentil soup' then raise exception 'T1: second name not kept: %', v_alt; end if;

  insert into public.menu_items (id, menu_id, restaurant_id, name, source, status)
  values ('e3330000-0000-4000-8000-0000000000b2', 'e3330000-0000-4000-8000-0000000000a1',
          'e3330000-0000-4000-8000-000000000001', 'Ayran', 'csv', 'in_review');
  if (select printed_name_alt from public.menu_items where id = 'e3330000-0000-4000-8000-0000000000b2') is not null then
    raise exception 'T2: a line with no second name is not null';
  end if;

  update public.menu_items set printed_name_alt = repeat('x', 200) where id = 'e3330000-0000-4000-8000-0000000000b2';
  begin
    update public.menu_items set printed_name_alt = repeat('x', 201) where id = 'e3330000-0000-4000-8000-0000000000b2';
  exception when check_violation then v_denied := true;
  end;
  if not v_denied then raise exception 'T3: a 201-character second name was accepted'; end if;
end $$;

rollback;
