-- What the drinks poured against what was counted, per good (r114
-- drinks-r114-1, DD-r113-48). One read for the drinks page: for every good a
-- live drink's current recipe draws, how much the shelf counts say went
-- (counted use) against how much the book took off (booked), and the gap.
--
-- THE FIGURE, per good, between two live counts cf < cl:
--
--     counted use = cf.counted_qty + arrived - cl.counted_qty
--     booked      = sold - voided back + wasted + comped
--     gap         = counted use - booked      (> 0: gone without the book)
--
-- All in the good's own ledger unit (its uom); the gateway prices the gap by
-- the inventory list's one unit cost, never here.
--
--   * The count pair is inventory_analytics' (days_of_stock_from_real_use,
--     the cl/cf LATERALs) verbatim, WITHOUT its food/supply kind filter: a
--     drink's goods are counted too. "Arrived" is that view's arrival rule
--     verbatim (purchase, initial, a transfer leg, any source 'order' row, a
--     'return' out to the vendor), so this figure and the Usage card's
--     counted use of the same pair are one number.
--   * Booked, for the rows in (cf, cl] that are not arrivals, by the
--     inventory_transaction_type enum (baseline): 'sale' rows out, less
--     'return' rows back (a void), plus 'waste' and 'comp' rows out. Every
--     other type ('adjustment', 'reconciliation', 'correction') is a book fix
--     the counts already hold, as the view says.
--   * by_drink: what each drink drew of the good, exact
--     (recipe_draws.exact_micro / (base_per_unit x 1e6)), sales in (cf, cl]
--     still standing at cl. Context, not a term of the gap: booked units
--     carry a remainder (W1 in a_recipe_draw_keeps_its_remainder), and a till
--     button sold as itself draws no recipe.
--
-- BY THE GLASS (r115 drinks-r115-3). A good a drink pours by the glass
-- (recipe_draw_route says 'pour', or a 'pour' draw in 90 days) is kept in
-- whole containers: its uom is 'bottle' or 'keg', a count is of sealed ones
-- (stock_counts.expected_qty is SUM(inventory_lots.qty); the open bottle's ml
-- is inventory_lots.open_bottle_ml), and record_glass_pour books one 'sale'
-- row of the bottles a pour OPENED. Both sides are whole sealed containers,
-- so the same figure holds, coarser: sealed bottles gone against bottles the
-- book opened. An over-pour or a bottle that walked shows once a bottle is
-- opened that the book did not open. `by_the_glass` says so; no ml is
-- converted and the gateway prices the gap per container, the inventory
-- list's one unit cost. Rejected: withholding every such good (a normal bar
-- then measured almost nothing), and an ml figure from pour_events (no count
-- records the open bottle's ml, so counted use in ml does not exist).
--
-- MEASURED ONLY WHEN THE BOOK RECORDS OPENS (DD-r115-31 step 2). Such a good is
-- measured only when record_glass_pour booked a bottle opened between the two
-- counts: its ledger 'sale' row carries metadata.bottles_opened. Without one the
-- house may be pouring and not recording it, and every sealed bottle gone would
-- read as a gap, so it is withheld (no_opens), never estimated. A whole bottle
-- sold at the till is a 'sale' row too and is NOT a record of a pour.
-- by_drink for such a good is in containers as well: the exact ml the drinks'
-- 'pour' draws took (the draw record_glass_pour booked) over the good's own
-- container size; a good with no size says nothing, never a default 750 ml.
-- KNOWN LIMIT: a house that counts the open bottle as a bottle at one count and
-- not at the other moves the gap by one bottle. The sheet says so.
--
-- WITHHELD (a reason, no figure), first that applies:
--   by_the_glass  poured by the glass but kept in a unit that is not a whole
--                 container (its unit changed): the counts and the book's
--                 bottles opened are not in one unit.
--   few_counts    fewer than two qualifying counts.
--   found_more    the counts found more than arrived (an unbooked delivery).
--   on_a_dish     the good is on a live dish's current recipe, which the till
--                 does not draw (ADR 0360); `dishes` says how many.
--   till_waiting  a till line for a drink that pours the good waits in
--                 pos_unresolved_lines (raw ->> 'cocktail_id', compared as
--                 text so a bad id never breaks the read) since the first
--                 count; `waiting` says how many.
--   no_opens      poured by the glass, and the book opened no container of it
--                 between the counts.
--
-- Coordination with inventory-r113-g1 (DD-r113-56, the Usage card's "where
-- it went" split): both read the same ledger rows; neither redefines the
-- other's figure. That split is of the booked side by recipe; this is booked
-- against the counts.
--
-- SECURITY INVOKER, search_path '', EXECUTE for service_role only (the
-- gateway). Every read is filtered on restaurant_id = p_restaurant.
--
-- The session's calls under the founder's /goal of 2026-11-07 (PR body):
-- goods are those on a drink's own line (a good reached only through a
-- house-made component is not listed); a waiting till line since the first
-- count withholds, not only one queued inside the window (it is queued when
-- the till syncs, which can be after the sale); a withheld good carries no
-- figure at all, by_drink included.

begin;

create function public.drinks_poured_vs_counted(p_restaurant uuid)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $fn$
with drinks as (
  select c.id as cocktail_id,
         coalesce(nullif(btrim(c.display_name), ''), c.name) as name,
         rc.version_id
    from public.cocktails c
    join public.recipe_current rc on rc.cocktail_id = c.id and rc.restaurant_id = p_restaurant
   where c.restaurant_id = p_restaurant and c.deleted_at is null
), lines as (
  select d.cocktail_id, rl.inventory_id, rl.base_unit
    from drinks d
    join public.recipe_lines rl on rl.version_id = d.version_id and rl.restaurant_id = p_restaurant
   where rl.inventory_id is not null
), goods as (
  select ri.id, ri.display_name, ri.uom, ri.bottle_size_ml
    from public.restaurant_inventory ri
   where ri.restaurant_id = p_restaurant
     and coalesce(ri.is_active, true) and ri.deleted_at is null
     and ri.id in (select l.inventory_id from lines l)
), measured as (
  select ri.id as inventory_id,
         ri.display_name as name,
         ri.uom,
         cf.counted_at as since,
         cl.counted_at as until,
         (cf.counted_qty + coalesce(cu.arrived, 0) - cl.counted_qty)::bigint as counted_use,
         coalesce(cu.sold, 0)::bigint as sold,
         coalesce(cu.voided_back, 0)::bigint as voided_back,
         coalesce(cu.wasted, 0)::bigint as wasted,
         coalesce(cu.comped, 0)::bigint as comped,
         coalesce(cu.opened, false) as opened,
         (exists (select 1 from lines l
                   where l.inventory_id = ri.id
                     and (public.recipe_draw_route(l.base_unit, ri.uom, ri.bottle_size_ml::integer)).via = 'pour')
          or exists (select 1 from public.recipe_draws rd
                      where rd.restaurant_id = p_restaurant and rd.inventory_id = ri.id and rd.via = 'pour'
                        and coalesce(rd.occurred_at, rd.created_at) > now() - '90 days'::interval)) as by_the_glass,
         (select count(distinct rcd.dish_id)
            from public.recipe_current_dish rcd
            join public.dishes di on di.id = rcd.dish_id and di.restaurant_id = p_restaurant and di.deleted_at is null
            join public.recipe_lines rl on rl.version_id = rcd.version_id and rl.restaurant_id = p_restaurant
           where rcd.restaurant_id = p_restaurant and rl.inventory_id = ri.id)::int as dishes,
         (select count(*)
            from public.pos_unresolved_lines u
           where u.restaurant_id = p_restaurant and not u.resolved
             and cf.counted_at is not null and u.created_at > cf.counted_at
             and (u.raw ->> 'cocktail_id') in (select l.cocktail_id::text from lines l where l.inventory_id = ri.id))::int as waiting,
         bd.by_drink
    from goods ri
     -- A good's last live count in 30 days ... (inventory_analytics, less its
     -- food/supply kind filter, restaurant_id added)
     LEFT JOIN LATERAL (
       SELECT sc.counted_at, sc.counted_qty
         FROM public.stock_counts sc
        WHERE sc.inventory_id = ri.id AND sc.stock_state = 'live'
          AND sc.restaurant_id = p_restaurant
          AND sc.counted_at > now() - '30 days'::interval
        ORDER BY sc.counted_at DESC
        LIMIT 1
     ) cl ON true
     -- ... and one 3+ days before it: the earliest within 30 days of it, else
     -- the latest before that (within 90 days).
     LEFT JOIN LATERAL (
       SELECT sc.counted_at, sc.counted_qty
         FROM public.stock_counts sc
        WHERE sc.inventory_id = ri.id AND sc.stock_state = 'live'
          AND sc.restaurant_id = p_restaurant
          AND sc.counted_at > now() - '90 days'::interval
          AND sc.counted_at <= cl.counted_at - '3 days'::interval
        ORDER BY (sc.counted_at >= cl.counted_at - '30 days'::interval) DESC,
                 CASE WHEN sc.counted_at >= cl.counted_at - '30 days'::interval THEN sc.counted_at END ASC,
                 sc.counted_at DESC
        LIMIT 1
     ) cf ON true
     -- What arrived between the counts (the view's arrival rule), and what the
     -- book took off between them otherwise.
     LEFT JOIN LATERAL (
       SELECT sum(t.quantity_change) FILTER (WHERE k.arrival) AS arrived,
              sum(-t.quantity_change) FILTER (WHERE NOT k.arrival AND t.transaction_type = 'sale' AND t.quantity_change < 0) AS sold,
              sum(t.quantity_change) FILTER (WHERE NOT k.arrival AND t.transaction_type = 'return' AND t.quantity_change > 0) AS voided_back,
              sum(-t.quantity_change) FILTER (WHERE NOT k.arrival AND t.transaction_type = 'waste' AND t.quantity_change < 0) AS wasted,
              sum(-t.quantity_change) FILTER (WHERE NOT k.arrival AND t.transaction_type = 'comp' AND t.quantity_change < 0) AS comped,
              -- A container record_glass_pour opened (it alone writes this key on a 'sale' row).
              bool_or(t.transaction_type = 'sale' AND t.quantity_change < 0 AND t.metadata ? 'bottles_opened') AS opened
         FROM public.inventory_transactions t
        CROSS JOIN LATERAL (SELECT t.transaction_type IN ('purchase', 'initial', 'transfer')
                                   OR (t.source)::text = 'order'
                                   OR (t.transaction_type = 'return' AND t.quantity_change < 0) AS arrival) k
        WHERE cf.counted_at IS NOT NULL
          AND t.restaurant_id = p_restaurant
          AND t.inventory_id = ri.id AND (t.stock_type)::text = 'live'
          AND t.transaction_date > cf.counted_at
          AND t.transaction_date <= cl.counted_at
     ) cu ON true
     -- What each drink drew of it, exact, for sales in the window still standing at cl:
     -- in the good's unit, or for a good kept in containers its 'pour' ml over the container's size.
     LEFT JOIN LATERAL (
       SELECT jsonb_agg(jsonb_build_object('cocktail_id', x.cocktail_id, 'name', x.name, 'qty', x.qty)
                        ORDER BY x.qty DESC, x.name) AS by_drink
         FROM (
           SELECT rd.cocktail_id, max(d.name) AS name,
                  CASE WHEN rd.via = 'pour'
                       THEN round(sum(rd.exact_micro::numeric / (rd.base_per_unit * 1000000)) / ri.bottle_size_ml, 4)
                       ELSE round(sum(rd.exact_micro::numeric / (rd.base_per_unit * 1000000)), 3) END AS qty
             FROM public.recipe_draws rd
             LEFT JOIN drinks d ON d.cocktail_id = rd.cocktail_id
            WHERE cf.counted_at IS NOT NULL
              AND rd.restaurant_id = p_restaurant AND rd.inventory_id = ri.id
              AND CASE WHEN ri.uom IN ('bottle', 'keg') THEN rd.via = 'pour' AND ri.bottle_size_ml > 0 ELSE rd.via = 'book' END
              AND coalesce(rd.occurred_at, rd.created_at) > cf.counted_at
              AND coalesce(rd.occurred_at, rd.created_at) <= cl.counted_at
              AND (rd.voided_at IS NULL OR rd.voided_at > cl.counted_at)
            GROUP BY rd.cocktail_id, rd.via
         ) x
     ) bd ON true
), judged as (
  select m.*,
         case when m.by_the_glass and coalesce(m.uom, '') not in ('bottle', 'keg') then 'by_the_glass'
              when m.since is null then 'few_counts'
              when m.counted_use < 0 then 'found_more'
              when m.dishes > 0 then 'on_a_dish'
              when m.waiting > 0 then 'till_waiting'
              when m.by_the_glass and not m.opened then 'no_opens'
         end as withheld,
         m.sold - m.voided_back + m.wasted + m.comped as booked
    from measured m
)
select jsonb_build_object(
  'goods', coalesce(jsonb_agg(jsonb_build_object(
      'inventory_id', j.inventory_id,
      'name', j.name,
      'uom', j.uom,
      'withheld', j.withheld,
      'by_the_glass', j.by_the_glass,
      'dishes', j.dishes,
      'waiting', j.waiting,
      'since', case when j.withheld is null then j.since end,
      'until', case when j.withheld is null then j.until end,
      'counted_use', case when j.withheld is null then j.counted_use end,
      'sold', case when j.withheld is null then j.sold end,
      'voided_back', case when j.withheld is null then j.voided_back end,
      'wasted', case when j.withheld is null then j.wasted end,
      'comped', case when j.withheld is null then j.comped end,
      'booked', case when j.withheld is null then j.booked end,
      'gap', case when j.withheld is null then j.counted_use - j.booked end,
      'by_drink', case when j.withheld is null then coalesce(j.by_drink, '[]'::jsonb) else '[]'::jsonb end)
    ORDER BY (j.withheld IS NULL) DESC, abs(j.counted_use - j.booked) DESC NULLS LAST, j.name, j.inventory_id), '[]'::jsonb))
  from judged j
$fn$;

comment on function public.drinks_poured_vs_counted(uuid) is
  'Per good a live drink''s current recipe draws: counted use between two live counts (inventory_analytics'' pair and arrival rule, any kind) against booked (sale less return, plus waste and comp), and the gap (a good poured by the glass in whole sealed containers, by_the_glass); or why it is withheld (by_the_glass when not kept in containers, few_counts, found_more, on_a_dish, till_waiting, no_opens). Read by the gateway only.';

revoke all on function public.drinks_poured_vs_counted(uuid) from public, anon, authenticated;
grant execute on function public.drinks_poured_vs_counted(uuid) to service_role;

-- The grants are what keep a browser off it: assert them.
do $chk$
begin
  if has_function_privilege('anon', 'public.drinks_poured_vs_counted(uuid)', 'execute')
     or has_function_privilege('authenticated', 'public.drinks_poured_vs_counted(uuid)', 'execute') then
    raise exception 'drinks_poured_vs_counted must not be executable by anon or authenticated';
  end if;
  if not has_function_privilege('service_role', 'public.drinks_poured_vs_counted(uuid)', 'execute') then
    raise exception 'drinks_poured_vs_counted must be executable by service_role';
  end if;
  if (select prosecdef from pg_proc where oid = 'public.drinks_poured_vs_counted(uuid)'::regprocedure) then
    raise exception 'drinks_poured_vs_counted must be SECURITY INVOKER';
  end if;
end $chk$;

commit;
