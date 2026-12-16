-- The kept-menus list counts each menu's live lines in one grouped read (r114 menu-g5).
--
-- GET /menu-versions says how many lines each kept menu still has (a discarded
-- line no longer counts). The gateway paged every live line's id, 1,000 rows
-- per sequential round trip, and the page polls that GET every 5 s while a
-- read is under a minute old: a house with 52 weekly menus of 300 lines was
-- 16 round trips per poll. This returns one row per menu instead.
--
-- The rules, each one written here once:
--   * only this house's lines (p_restaurant_id), even if another house's
--     menu id is passed in p_menu_ids;
--   * a line whose status is 'discarded' is not counted (status is NOT NULL);
--   * a menu with no live line returns no row (the gateway's 0 stands).
--
-- SECURITY INVOKER: the gateway calls it with the service role and passes the
-- session's house; no browser role may execute it.
create or replace function public.menu_live_line_counts(
  p_restaurant_id uuid,
  p_menu_ids uuid[]
)
returns table (menu_id uuid, live bigint)
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  select mi.menu_id, count(*)::bigint as live
    from public.menu_items mi
   where mi.restaurant_id = p_restaurant_id
     and mi.menu_id = any (p_menu_ids)
     and mi.status <> 'discarded'
   group by mi.menu_id
$$;

comment on function public.menu_live_line_counts(uuid, uuid[]) is
  'Live (not discarded) menu_items per menu for one house; one row per menu with any live line. Gateway only (r114 menu-g5).';

revoke all on function public.menu_live_line_counts(uuid, uuid[]) from public, anon, authenticated;
grant execute on function public.menu_live_line_counts(uuid, uuid[]) to service_role;
