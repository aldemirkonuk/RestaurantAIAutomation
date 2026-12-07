-- r113 invoices-r113-3a (DD-r111-34, DD-r108-73 as narrowed): before a paper
-- is sealed, the receipts page says which drinks' cost a serve it moves.
--
-- The preview must cost a drink exactly as /cocktails will after the seal, so
-- it may not keep a second copy of which lots count toward a good's invoice
-- cost (the selector's narrowing: never re-filter lots in TypeScript). This
-- migration moves the lot filter of `inventory_lot_invoice_cost` into one
-- per-lot view, `inventory_lot_invoice_terms`, and rebuilds the cost view on
-- it with the same columns and the same figures. The preview's function reads
-- the same terms view, so the filter exists once.
--
-- `inventory_lot_invoice_cost_apart` gives, per good, the cost view's own
-- terms over every lot that is NOT on the given deliveries (the sum of
-- qty x cost unrounded, so the caller rounds once), and the live units each
-- given delivery holds. Those units are counted the way
-- `finalise_delivery_cost` picks the lots it re-costs (live, qty above 0, on
-- that delivery, whatever their provenance), because sealing re-costs exactly
-- those lots and stamps them with the sealed provenance.

begin;

create or replace view public.inventory_lot_invoice_terms
  with (security_invoker = true) as
select id as lot_id,
       inventory_id,
       restaurant_id,
       delivery_id,
       qty,
       unit_cost,
       cost_state,
       ((cost_provenance)::text = 'invoice'::text and unit_cost is not null and unit_cost > 0) as invoiced
  from public.inventory_lots
 where (stock_state)::text = 'live'::text
   and qty > 0
   and (cost_provenance)::text <> 'sample'::text;

comment on view public.inventory_lot_invoice_terms is
  'One row per live, non-sample lot with units on hand: the lots a good''s invoice cost is worked from. '
  'invoiced: on an invoice at a cost above 0. inventory_lot_invoice_cost and '
  'inventory_lot_invoice_cost_apart both read this, so the filter exists once.';

revoke all on public.inventory_lot_invoice_terms from anon, authenticated;
grant select on public.inventory_lot_invoice_terms to service_role;

-- Same columns, same order, same figures as 20270920100000; only the source moved.
create or replace view public.inventory_lot_invoice_cost
  with (security_invoker = true) as
select inventory_id,
       restaurant_id,
       sum(qty)::bigint as stock_qty,
       coalesce(sum(qty) filter (where invoiced), 0)::bigint as invoice_qty,
       round(
         sum((qty)::numeric * unit_cost) filter (where invoiced)
           / nullif(sum(qty) filter (where invoiced), 0)::numeric,
         6) as invoice_wac,
       coalesce(sum(qty) filter (where invoiced and cost_state = 'final'), 0)::bigint as settled_qty
  from public.inventory_lot_invoice_terms
 group by inventory_id, restaurant_id;

create or replace function public.inventory_lot_invoice_cost_apart(
  p_restaurant_id uuid,
  p_delivery_ids uuid[],
  p_inventory_ids uuid[]
) returns table (
  inventory_id uuid,
  delivery_id uuid,
  stock_qty bigint,
  invoice_qty bigint,
  invoice_value numeric,
  settled_qty bigint
)
language sql
stable
security invoker
set search_path = public
as $$
  -- The rest: every lot of the good that is not on the given deliveries,
  -- with the cost view's own filter. delivery_id is null on this row.
  select t.inventory_id,
         null::uuid,
         sum(t.qty)::bigint,
         coalesce(sum(t.qty) filter (where t.invoiced), 0)::bigint,
         sum((t.qty)::numeric * t.unit_cost) filter (where t.invoiced),
         coalesce(sum(t.qty) filter (where t.invoiced and t.cost_state = 'final'), 0)::bigint
    from public.inventory_lot_invoice_terms t
   where t.restaurant_id = p_restaurant_id
     and t.inventory_id = any (p_inventory_ids)
     and (t.delivery_id is null or not (t.delivery_id = any (p_delivery_ids)))
   group by t.inventory_id
  union all
  -- Each given delivery's live units: the lots finalise_delivery_cost re-costs.
  select l.inventory_id,
         l.delivery_id,
         sum(l.qty)::bigint,
         null::bigint,
         null::numeric,
         null::bigint
    from public.inventory_lots l
   where l.restaurant_id = p_restaurant_id
     and l.inventory_id = any (p_inventory_ids)
     and l.delivery_id = any (p_delivery_ids)
     and (l.stock_state)::text = 'live'::text
     and l.qty > 0
   group by l.inventory_id, l.delivery_id;
$$;

comment on function public.inventory_lot_invoice_cost_apart(uuid, uuid[], uuid[]) is
  'Per good, the invoice-cost terms of its lots that are not on the given deliveries (delivery_id null), '
  'and the live units each given delivery holds (delivery_id set). The receipts preview adds the sealed '
  'price to those units and rounds once, exactly as inventory_lot_invoice_cost would after the seal.';

revoke all on function public.inventory_lot_invoice_cost_apart(uuid, uuid[], uuid[]) from public, anon, authenticated;
grant execute on function public.inventory_lot_invoice_cost_apart(uuid, uuid[], uuid[]) to service_role;

commit;
