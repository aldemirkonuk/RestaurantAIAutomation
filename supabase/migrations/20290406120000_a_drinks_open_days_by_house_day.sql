-- The house days the till was open and synced (r113 drinks, prep from what sold).
--
-- recipe_sales_by_day returns only per-drink cells, so a day the till never synced
-- (or the house was shut) looked the same as a day a drink sold nothing, and Plan
-- prep averaged it in as a 0. This names the days that DID have a check, so a
-- missing day is left out of the mean instead of read as 0.
--
--   ["yyyy-mm-dd", ...]   oldest first, one entry per house day with at least one
--                         closed, non-voided check of p_restaurant in the window
--
-- The same rules as recipe_sales_by_day, so the two always agree on what a day is:
--   * only this house's checks (p_restaurant);
--   * a voided check is left out; only a closed check counts (closed_at not null);
--   * dated by the HOUSE's day, (closed_at at time zone p_zone)::date;
--   * the window is p_from .. p_to inclusive, cut at house midnights.
-- A day with checks and no drink on them is still an open day: the till was read.
--
-- SECURITY INVOKER, service_role only, like its sibling; the gateway resolves the
-- zone before it calls and names the house through TenantGuard.

create or replace function public.recipe_open_days(
  p_restaurant uuid,
  p_zone text,
  p_from date,
  p_to date
) returns jsonb
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  select coalesce(jsonb_agg(to_char(d.day, 'YYYY-MM-DD') order by d.day), '[]'::jsonb)
    from (
      select distinct (c.closed_at at time zone p_zone)::date as day
        from public.pos_checks c
       where c.restaurant_id = p_restaurant
         and c.closed_at is not null
         and c.voided is not true
         and c.closed_at >= (p_from::timestamp at time zone p_zone)
         and c.closed_at < ((p_to + 1)::timestamp at time zone p_zone)
    ) d;
$$;

comment on function public.recipe_open_days(uuid, text, date, date) is
  'The house days in a window that have at least one closed, unvoided check of this house, as a jsonb array of yyyy-mm-dd, oldest first; the days a drink''s sales cells can be trusted to say 0 (r113 drinks).';

revoke all on function public.recipe_open_days(uuid, text, date, date) from public, anon, authenticated;
grant execute on function public.recipe_open_days(uuid, text, date, date) to service_role;
