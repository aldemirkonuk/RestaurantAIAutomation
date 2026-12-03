-- A two-language menu keeps both printed names on one line (r111 menu-g3).
-- printed_name_alt is the same line's name in a second printed language,
-- exactly as printed by the menu; never a translation. Null when the line
-- prints one language, and always null on CSV and typed lines. At most 200
-- characters, like the printed description.

alter table public.menu_items
  add column if not exists printed_name_alt text null;

alter table public.menu_items
  drop constraint if exists menu_items_printed_name_alt_len;
alter table public.menu_items
  add constraint menu_items_printed_name_alt_len check (printed_name_alt is null or char_length(printed_name_alt) <= 200);

comment on column public.menu_items.printed_name_alt is
  'r111 menu-g3: the line''s name in a second printed language, exactly as printed; null when one language prints. Never a translation.';
