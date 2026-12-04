-- A drink's sales, by house day, from the till's own checks (r112 inventory g2).
--
-- A drink's sheet had no figure for how much of it sells. The till already
-- says so: every line of a stored check carries its qty, whether it was
-- comped, and the drink it was mapped to at ingest (pos_checks.items[].cocktail_id,
-- stamped by pos-hub.service). This reads those lines back, summed per drink
-- per house day, as ONE jsonb value
--
--   { "<cocktail_id>": { "yyyy-mm-dd": [sold, given, unread], ... }, ... }
--
-- so 60 drinks x 30 days (1,800 cells) is one row, never cut by PostgREST's
-- 1,000-row cap, and a busy house's check items never cross the wire.
--
-- The rules, each one written here once:
--   * only this house's checks (p_restaurant);
--   * a voided check is left out (a void re-send flips the row's `voided`);
--   * only a closed check counts (closed_at not null), dated by the HOUSE's day:
--     (closed_at at time zone p_zone)::date, so a 23- or 25-hour DST day is
--     still one day;
--   * sold = the qty of lines not comped, given = the qty of comped lines;
--   * a negative qty (a refund line) nets on its own day and is never clamped;
--   * a line whose qty is not a number is never guessed: it is counted in
--     `unread` (lines), not in sold or given.
--
-- SECURITY INVOKER: the gateway calls it with the service role and its route
-- names the house (TenantGuard); a caller under RLS sees only what its own
-- policies already let it read. An unknown zone raises (Postgres refuses it),
-- and the gateway resolves the zone before it calls.

create or replace function public.recipe_sales_by_day(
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
  with lines as (
    select l.item ->> 'cocktail_id' as cocktail_id,
           (c.closed_at at time zone p_zone)::date as day,
           case when jsonb_typeof(l.item -> 'qty') = 'number' then (l.item ->> 'qty')::numeric end as qty,
           coalesce(l.item ->> 'comped', 'false') = 'true' as comped
      from public.pos_checks c
      cross join lateral jsonb_array_elements(
        case when jsonb_typeof(c.items) = 'array' then c.items else '[]'::jsonb end
      ) as l(item)
     where c.restaurant_id = p_restaurant
       and c.closed_at is not null
       and c.voided is not true
       and c.closed_at >= (p_from::timestamp at time zone p_zone)
       and c.closed_at < ((p_to + 1)::timestamp at time zone p_zone)
       and jsonb_typeof(l.item -> 'cocktail_id') = 'string'
  ),
  days as (
    select cocktail_id,
           day,
           coalesce(sum(qty) filter (where not comped), 0) as sold,
           coalesce(sum(qty) filter (where comped), 0) as given,
           count(*) filter (where qty is null) as unread
      from lines
     group by cocktail_id, day
  ),
  drinks as (
    select cocktail_id,
           jsonb_object_agg(to_char(day, 'YYYY-MM-DD'), jsonb_build_array(sold, given, unread)) as by_day
      from days
     group by cocktail_id
  )
  select coalesce(jsonb_object_agg(cocktail_id, by_day), '{}'::jsonb) from drinks;
$$;

comment on function public.recipe_sales_by_day(uuid, text, date, date) is
  'Each drink''s till sales by house day, as one jsonb {cocktail_id: {yyyy-mm-dd: [sold, given, unread_lines]}}: closed, unvoided checks of this house only, comped lines as given, a negative qty netted on its own day (r112 inventory g2).';

revoke all on function public.recipe_sales_by_day(uuid, text, date, date) from public, anon, authenticated;
grant execute on function public.recipe_sales_by_day(uuid, text, date, date) to service_role;
