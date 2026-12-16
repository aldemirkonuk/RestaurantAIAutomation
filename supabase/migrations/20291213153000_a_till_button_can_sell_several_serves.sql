-- A till button can sell several serves of its drink (r115 drinks-g1).
--
-- One sale was one serve everywhere: the recipe draw took `serves: qty`
-- (pos-hub.service.ts) and recipe_sales_by_day summed `qty`. A "Negroni
-- pitcher" button that pours four Negronis drew the goods of one, and Sold,
-- prep, spend and the KPI counted one.
--
-- serves_per_sale says how many serves of the recipe one sale of the button
-- is: 4 for a pitcher, 2 for a carafe, 0.5 for a half pour. NULL means 1.
-- It belongs to the BUTTON, so it lives on the mapping, next to sale_unit
-- and sale_volume_ml for shelf goods.
--
-- The ingest stamps the number onto each check line it maps (items[].
-- serves_per_sale), and this function reads the stamp. It never joins the
-- mapping at read time: a change to the number would otherwise rewrite every
-- past day, and Sold would no longer match the stock that was drawn. So a
-- line booked before the number was set stays 1 serve, and the drink's sheet
-- says from which day the number applies (serves_per_sale_set_at).
--
-- recipe_sales_by_day keeps its cell [sold, given, unread]; sold and given
-- are now SERVES: each line's qty times its stamp, 1 when there is no stamp.
-- A refund line's negative qty scales the same way. A stamp that is not a
-- number (or null) is never guessed: the line is counted in unread.
--
-- Version: past every migration on main and on every open ref at writing
-- (newest seen: 20291212140000).

alter table public.pos_item_mappings
  add column if not exists serves_per_sale numeric null,
  add column if not exists serves_per_sale_set_at timestamptz null;

alter table public.pos_item_mappings
  add constraint pos_item_mappings_serves_per_sale_band
    check (serves_per_sale is null or (serves_per_sale >= 0.25 and serves_per_sale <= 50));

alter table public.pos_item_mappings
  add constraint pos_item_mappings_serves_per_sale_needs_a_recipe
    check (serves_per_sale is null or cocktail_id is not null);

-- cocktail_id is ON DELETE SET NULL (20271015100000). Without this, deleting
-- a recipe that a pitcher button sells would fail the check above, and the
-- recipe could never be deleted. A button that no longer names a recipe has
-- no serves of one.
create or replace function public.pos_item_mappings_serves_follow_the_recipe()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if new.cocktail_id is null then
    new.serves_per_sale := null;
    new.serves_per_sale_set_at := null;
  end if;
  return new;
end;
$$;

drop trigger if exists pos_item_mappings_serves_follow_the_recipe on public.pos_item_mappings;
create trigger pos_item_mappings_serves_follow_the_recipe
  before insert or update of cocktail_id, serves_per_sale on public.pos_item_mappings
  for each row execute function public.pos_item_mappings_serves_follow_the_recipe();

comment on column public.pos_item_mappings.serves_per_sale is
  'How many serves of its recipe one sale of this till button is (a pitcher 4, a half pour 0.5), 0.25 to 50, or NULL for 1. Only on a button that names a recipe. Stamped onto each check line at ingest; the recipe draw and recipe_sales_by_day read the stamp, never this column (r115 drinks-g1).';
comment on column public.pos_item_mappings.serves_per_sale_set_at is
  'When serves_per_sale was last set. Lines booked before it kept the number they were stamped with (1 when none).';

-- A line keeps what it counted (r115 review, finding 1).
--
-- A till re-sends a closed check for a tip edit, a retry or a void, and the
-- ingest rebuilds every line from the mapping as it is then. The stock draw is
-- keyed by the sale and does not move again, so the stored line must not move
-- either. INVARIANT: the serves a stored line counts and the serves its draw
-- took are the same number, whatever the button says later.
--
-- It is kept here, not in the gateway, because the upsert holds the check's
-- row lock: two deliveries of one check cannot each store their own number.
-- The gateway then draws from the line as stored. items[].sale_key is the key
-- the line's draw is booked under (recipe_draws.sale_key).
--   K1 Drawn: the line keeps its recipe and its serves.
--   K2 Not drawn (queued, short, failed), same recipe, check was closed: it
--      keeps its serves, and the retry draws those.
--   K3 Not drawn and the button names another recipe, or the check was still
--      open: the new recipe and number stand, and the draw that follows uses them.
--   K4 A refund line (qty below 0) takes the recipe and serves of the sale it
--      refunds on the same check.
--   K5 'not_known' where no number is true: the draw was given back by a void
--      and the check came back as a sale (a key never draws twice), or the
--      line left the check and returned. recipe_sales_by_day counts it unread.
--   A drawn line stored before lines carried a sale_key was counted, and
--   drawn, as 1 a sale: it stays null.
create or replace function public.pos_checks_lines_keep_their_serves()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_old jsonb; v_drew jsonb; v_out jsonb[] := '{}'; v_key text; v_i integer;
  e jsonb; o jsonb; v_pair jsonb;
  v_unvoided boolean := old.voided is true and new.voided is not true;
begin
  if jsonb_typeof(new.items) is distinct from 'array' or jsonb_typeof(old.items) is distinct from 'array' then
    return new;
  end if;
  select coalesce(jsonb_object_agg(l ->> 'sale_key', l), '{}'::jsonb) into v_old
    from jsonb_array_elements(old.items) l where jsonb_typeof(l -> 'sale_key') = 'string';
  select coalesce(jsonb_object_agg(d.sale_key, d.cocktail_id), '{}'::jsonb) into v_drew
    from (select distinct on (r.sale_key) r.sale_key, r.cocktail_id from public.recipe_draws r
           where r.restaurant_id = new.restaurant_id
             and r.sale_key in (select l ->> 'sale_key' from jsonb_array_elements(new.items) l)) d;

  for e in select l from jsonb_array_elements(new.items) with ordinality as t(l, n) order by n loop
    v_key := e ->> 'sale_key';
    o := v_old -> v_key;
    v_pair := null;
    if v_drew ? v_key then
      if o is not null and o ->> 'cocktail_id' = coalesce(v_drew ->> v_key, o ->> 'cocktail_id') then
        v_pair := jsonb_build_object('cocktail_id', o -> 'cocktail_id', 'serves_per_sale', o -> 'serves_per_sale');
      else
        v_pair := jsonb_build_object('cocktail_id', coalesce(v_drew ->> v_key, e ->> 'cocktail_id'),
                                     'serves_per_sale', case when v_old <> '{}'::jsonb then 'not_known' end);
      end if;
      if v_unvoided then
        v_pair := v_pair || '{"serves_per_sale": "not_known"}'::jsonb;
      end if;
    elsif old.closed_at is not null and o ->> 'cocktail_id' = e ->> 'cocktail_id' then
      v_pair := jsonb_build_object('serves_per_sale', o -> 'serves_per_sale');
    end if;
    v_out := array_append(v_out, e || coalesce(v_pair, '{}'::jsonb));
  end loop;

  -- K4, once every sold line is settled: the sale on this check as it is now,
  -- else as it was.
  for v_i in 1 .. coalesce(array_length(v_out, 1), 0) loop
    e := v_out[v_i];
    continue when e ->> 'sale_key' is null or jsonb_typeof(e -> 'qty') is distinct from 'number'
               or (e ->> 'qty')::numeric >= 0;
    select s.l into o
      from (select l, 1 as pref, n from unnest(v_out) with ordinality as t(l, n)
            union all
            select l, 2, n from jsonb_array_elements(old.items) with ordinality as t(l, n)) s
     where jsonb_typeof(s.l -> 'qty') = 'number' and (s.l ->> 'qty')::numeric > 0
       and coalesce(s.l ->> 'external_item_id', s.l ->> 'name') = coalesce(e ->> 'external_item_id', e ->> 'name')
     order by s.pref, s.n limit 1;
    if found then
      v_out[v_i] := e || jsonb_build_object('cocktail_id', o -> 'cocktail_id', 'serves_per_sale', o -> 'serves_per_sale');
    end if;
  end loop;
  new.items := to_jsonb(v_out);
  return new;
end;
$$;

drop trigger if exists pos_checks_lines_keep_their_serves on public.pos_checks;
create trigger pos_checks_lines_keep_their_serves
  before update of items on public.pos_checks
  for each row execute function public.pos_checks_lines_keep_their_serves();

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
  'Each drink''s till sales by house day, in SERVES, as one jsonb {cocktail_id: {yyyy-mm-dd: [sold, given, unread_lines]}}: closed, unvoided checks of this house only; a line counts qty x its stamped serves_per_sale (1 when unstamped); comped lines as given; a negative qty netted on its own day (r112 inventory g2, r115 drinks-g1).';

revoke all on function public.recipe_sales_by_day(uuid, text, date, date) from public, anon, authenticated;
grant execute on function public.recipe_sales_by_day(uuid, text, date, date) to service_role;
