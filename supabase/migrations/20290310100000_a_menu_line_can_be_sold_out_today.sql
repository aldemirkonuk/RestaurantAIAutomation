-- A line of the current menu can be marked sold out for today ("86", r112 menu-g1).
-- sold_out_until is when the mark ends by itself: the house's next 05:00 (its
-- service-day start), or now + 12 h when the house has no time zone. A mark
-- whose time has passed is no mark; nothing has to clear it. sold_out_by is the
-- person (public.users.user_id) who set it. Both are null together. The mark is
-- never carried into a draft copy of the menu, and never reaches the house's
-- goods, prices or the till.

alter table public.menu_items
  add column if not exists sold_out_until timestamptz null,
  add column if not exists sold_out_by uuid null;

alter table public.menu_items
  drop constraint if exists menu_items_sold_out_by_with_until;
alter table public.menu_items
  add constraint menu_items_sold_out_by_with_until check ((sold_out_until is null) = (sold_out_by is null));

comment on column public.menu_items.sold_out_until is
  'r112 menu-g1: the line is sold out until this moment (the house''s next 05:00, or +12 h without a time zone); null or past means not sold out.';
comment on column public.menu_items.sold_out_by is
  'r112 menu-g1: public.users.user_id of the member who marked the line sold out; null exactly when sold_out_until is null.';
