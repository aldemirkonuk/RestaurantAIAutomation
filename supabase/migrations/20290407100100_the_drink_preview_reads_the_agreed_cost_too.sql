-- r113 invoices-r113-3a, review fix: the what-if for a paper's drinks moved
-- only the invoice-cost columns of a good. Sealing also moves the good's
-- AGREED cost (inventory_lot_agreed_cost): a price from an accepted proposal
-- (provenance 'manual') and a cost-0 invoice line both make the delivery's lots
-- final at a unit cost, and the cost view of a good with no invoiced lot reads
-- that agreed average. The preview said "does not move it" for such a good.
--
-- `inventory_lot_invoice_cost_apart` now also returns, per row, the agreed
-- terms the agreed view would count: units that are final with a unit cost
-- (the view's own filter, which `inventory_lot_invoice_terms` already carries
-- for the rest; written out for the given deliveries' own live lots). The
-- caller adds each delivery's units at the sealed price, whatever the
-- provenance, and rounds once. The return type changes, so the function that
-- 20290407100000 made is dropped and made again with the same grants.

begin;

drop function if exists public.inventory_lot_invoice_cost_apart(uuid, uuid[], uuid[]);

create function public.inventory_lot_invoice_cost_apart(
  p_restaurant_id uuid,
  p_delivery_ids uuid[],
  p_inventory_ids uuid[]
) returns table (
  inventory_id uuid,
  delivery_id uuid,
  stock_qty bigint,
  invoice_qty bigint,
  invoice_value numeric,
  settled_qty bigint,
  agreed_qty bigint,
  agreed_value numeric
)
language sql
stable
security invoker
set search_path = public
as $$
  -- The rest: every lot of the good that is not on the given deliveries,
  -- with the cost views' own filter. delivery_id is null on this row.
  select t.inventory_id,
         null::uuid,
         sum(t.qty)::bigint,
         coalesce(sum(t.qty) filter (where t.invoiced), 0)::bigint,
         sum((t.qty)::numeric * t.unit_cost) filter (where t.invoiced),
         coalesce(sum(t.qty) filter (where t.invoiced and t.cost_state = 'final'), 0)::bigint,
         coalesce(sum(t.qty) filter (where t.cost_state = 'final' and t.unit_cost is not null), 0)::bigint,
         sum((t.qty)::numeric * t.unit_cost) filter (where t.cost_state = 'final' and t.unit_cost is not null)
    from public.inventory_lot_invoice_terms t
   where t.restaurant_id = p_restaurant_id
     and t.inventory_id = any (p_inventory_ids)
     and (t.delivery_id is null or not (t.delivery_id = any (p_delivery_ids)))
   group by t.inventory_id
  union all
  -- Each given delivery's live units: the lots finalise_delivery_cost re-costs,
  -- and what of them already counts toward the agreed cost.
  select l.inventory_id,
         l.delivery_id,
         sum(l.qty)::bigint,
         null::bigint,
         null::numeric,
         null::bigint,
         coalesce(sum(l.qty) filter (where l.cost_state = 'final' and l.unit_cost is not null
                                       and (l.cost_provenance)::text <> 'sample'::text), 0)::bigint,
         sum((l.qty)::numeric * l.unit_cost) filter (where l.cost_state = 'final' and l.unit_cost is not null
                                                      and (l.cost_provenance)::text <> 'sample'::text)
    from public.inventory_lots l
   where l.restaurant_id = p_restaurant_id
     and l.inventory_id = any (p_inventory_ids)
     and l.delivery_id = any (p_delivery_ids)
     and (l.stock_state)::text = 'live'::text
     and l.qty > 0
   group by l.inventory_id, l.delivery_id;
$$;

comment on function public.inventory_lot_invoice_cost_apart(uuid, uuid[], uuid[]) is
  'Per good, the invoice-cost and agreed-cost terms of its lots that are not on the given deliveries (delivery_id null), '
  'and the live units each given delivery holds, with what of them is already agreed (delivery_id set). The receipts preview '
  'adds the sealed price to those units and rounds once, exactly as the cost views would after the seal.';

revoke all on function public.inventory_lot_invoice_cost_apart(uuid, uuid[], uuid[]) from public, anon, authenticated;
grant execute on function public.inventory_lot_invoice_cost_apart(uuid, uuid[], uuid[]) to service_role;

commit;
