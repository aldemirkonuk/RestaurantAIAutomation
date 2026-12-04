-- A read menu line keeps the options and add-ons it prints (r112 menu-g2):
-- 'add chicken +4', 'choice of fries or salad', 'extra shot 1,50'. As printed,
-- beside the line: never a house price, never carried, never in the plan's
-- fingerprint or the menu diff's pairing. Sizes stay in printed_sizes.
-- [{label text, delta_minor integer|null, price_kind 'add'|'replace'|null}],
-- delta_minor in integer minor units of the line's money; null when the
-- option prints no price or prints it in another money. At most 12.

alter table public.menu_items
  add column if not exists printed_options jsonb null;

alter table public.menu_items
  drop constraint if exists menu_items_printed_options_fit;
alter table public.menu_items
  add constraint menu_items_printed_options_fit check (
    printed_options is null
    or (jsonb_typeof(printed_options) = 'array' and jsonb_array_length(printed_options) between 1 and 12)
  );

comment on column public.menu_items.printed_options is
  'r112 menu-g2: options and add-ons the line prints, as printed: [{label, delta_minor int|null, price_kind add|replace|null}]. Never a house price.';
