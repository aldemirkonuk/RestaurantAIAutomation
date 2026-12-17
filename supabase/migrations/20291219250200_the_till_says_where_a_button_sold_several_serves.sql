-- The till says where a button that sells several serves was rung (r115
-- drinks-r115-2, DD-r115-34).
--
-- Once "sold" means serves, the list values every serve at its LIST price:
-- Earned is sold x (net list price - cost) and the pour cost card divides by
-- sold x net list price. A four-serve pitcher rung at its own till price is
-- therefore counted as four list-price serves, and the list has to say so.
-- It can only say so if it knows such a line is in the window.
--
-- recipe_sales_by_day keeps its cell [sold, given, unread] and adds a FOURTH
-- number, only when it is above 0: the day's lines, not comped, whose STAMP
-- (items[].serves_per_sale) is a number other than 1. It reads the stamp and
-- never the mapping: a number set today changed no past sale, and a number
-- taken off today still priced the sales before it. Comped lines are on
-- neither side of Earned, so they are not counted. Nothing else in the body
-- changes; it is a_till_button_can_sell_several_serves' copy.
--
-- Version: renamed from 20291214090000 when rebuilt onto main (train-dec-drinks)
-- so it sorts after every migration main holds.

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
           case when jsonb_typeof(l.item -> 'qty') = 'number' then (l.item ->> 'qty')::numeric end
             * case coalesce(jsonb_typeof(l.item -> 'serves_per_sale'), 'null')
                 when 'null' then 1::numeric
                 when 'number' then (l.item ->> 'serves_per_sale')::numeric
               end as qty,
           -- The stamp itself: not a number is already unread above, so it is never "several serves".
           case when jsonb_typeof(l.item -> 'serves_per_sale') = 'number' then (l.item ->> 'serves_per_sale')::numeric else 1 end as per_sale,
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
           count(*) filter (where qty is null) as unread,
           count(*) filter (where not comped and qty is not null and per_sale <> 1) as several
      from lines
     group by cocktail_id, day
  ),
  drinks as (
    select cocktail_id,
           jsonb_object_agg(to_char(day, 'YYYY-MM-DD'), jsonb_build_array(sold, given, unread)
             || case when several > 0 then jsonb_build_array(several) else '[]'::jsonb end) as by_day
      from days
     group by cocktail_id
  )
  select coalesce(jsonb_object_agg(cocktail_id, by_day), '{}'::jsonb) from drinks;
$$;

comment on function public.recipe_sales_by_day(uuid, text, date, date) is
  'Each drink''s till sales by house day, in SERVES, as one jsonb {cocktail_id: {yyyy-mm-dd: [sold, given, unread_lines, several_serve_lines?]}}: closed, unvoided checks of this house only; a line counts qty x its stamped serves_per_sale (1 when unstamped); comped lines as given; a negative qty netted on its own day. The fourth number is there only above 0: lines, not comped, stamped with a number of serves other than 1 (r112 inventory g2, r115 drinks-g1, drinks-r115-2).';

revoke all on function public.recipe_sales_by_day(uuid, text, date, date) from public, anon, authenticated;
grant execute on function public.recipe_sales_by_day(uuid, text, date, date) to service_role;
