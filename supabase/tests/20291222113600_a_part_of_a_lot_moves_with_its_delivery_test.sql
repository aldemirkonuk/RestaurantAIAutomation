-- SQL tests for 20291222113600_a_part_of_a_lot_moves_with_its_delivery.sql:
-- the part of a lot that transfer_stock moves keeps its delivery, cost state,
-- age and tax basis, and the delivery's settlement reaches it exactly once.
--
-- Self-asserting; run with `psql -v ON_ERROR_STOP=1 -f` on a database built
-- from supabase/migrations. Synthetic fixtures, rolled back.
begin;

create function pg_temp.u(s text) returns uuid language sql immutable as $$ select md5('lot-part:' || s)::uuid $$;

insert into public.restaurants (id, name, slug) values (pg_temp.u('house'), 'SYNTHETIC Lot Part', 'synthetic-lot-part');
insert into public.restaurant_inventory (id, restaurant_id, kind, uom, display_name, identity_provenance) values
  (pg_temp.u('good'), pg_temp.u('house'), 'wine', 'bottle', 'SYNTHETIC Red', 'house_declared');
insert into public.storage_locations (id, restaurant_id, name, capacity_bottles) values
  (pg_temp.u('cellar'), pg_temp.u('house'), 'Cellar', 100), (pg_temp.u('bar'), pg_temp.u('house'), 'Bar', 100);
insert into public.deliveries (id, restaurant_id, state) values (pg_temp.u('delivery'), pg_temp.u('house'), 'VERIFIED');
-- 14 bottles of the delivery, provisional at 10, ten days old; 6 newer ones.
insert into public.inventory_lots (id, restaurant_id, inventory_id, location_id, delivery_id, qty, unit_cost, cost_provenance, cost_state, cost_tax_basis, received_at) values
  (pg_temp.u('lot'), pg_temp.u('house'), pg_temp.u('good'), pg_temp.u('cellar'), pg_temp.u('delivery'), 14, 10, 'estimated', 'provisional', 'net', now() - interval '10 days'),
  (pg_temp.u('newer'), pg_temp.u('house'), pg_temp.u('good'), pg_temp.u('bar'), null, 6, 20, 'manual', 'final', null, now() - interval '5 days');

-- Two bottles of the delivery sell before anything moves.
select public.apply_stock_movement(p_inventory_id => pg_temp.u('good'), p_stock_state => 'live', p_delta => -2,
  p_transaction_type => 'sale', p_source => 'pos', p_restaurant_id => pg_temp.u('house'));
select public.transfer_stock(pg_temp.u('good'), pg_temp.u('cellar'), pg_temp.u('bar'), 5);

-- T1: the part that moved says what its source lot says.
do $$
declare part record; src record;
begin
  select * into src from public.inventory_lots where id = pg_temp.u('lot');
  select * into strict part from public.inventory_lots
   where inventory_id = pg_temp.u('good') and id not in (pg_temp.u('lot'), pg_temp.u('newer'));
  if (src.qty, part.qty) is distinct from (7, 5) then raise exception 'T1: the lots hold % and %, not 7 and 5', src.qty, part.qty; end if;
  if part.location_id is distinct from pg_temp.u('bar') then raise exception 'T1: the part is not at the bar'; end if;
  if (part.delivery_id, part.cost_state, part.received_at, part.cost_tax_basis)
     is distinct from (src.delivery_id, src.cost_state, src.received_at, src.cost_tax_basis) then
    raise exception 'T1: the part lost its delivery, cost state, age or tax basis: %', part;
  end if;
end $$;

-- T2: settling the delivery reaches both parts, and moves no stock.
do $$
declare r jsonb;
begin
  r := public.finalise_delivery_cost(pg_temp.u('delivery'), pg_temp.u('good'), 9, 'invoice');
  if (r->>'lots_finalised')::int <> 2 or (r->>'bottles_finalised')::int <> 12 then
    raise exception 'T2: settled %, not 2 lots of 12 bottles', r;
  end if;
  if exists (select 1 from public.inventory_lots where delivery_id = pg_temp.u('delivery')
              and (unit_cost, cost_state) is distinct from (9::numeric, 'final')) then
    raise exception 'T2: a part of the delivery kept its first price';
  end if;
  if (select stock_live from public.restaurant_inventory where id = pg_temp.u('good')) <> 18 then
    raise exception 'T2: a move or a settlement changed the stock';
  end if;
end $$;

-- T3: the two bottles sold before the move owe their difference once, and
-- settling again owes nothing more.
do $$
declare r jsonb; owed numeric;
begin
  r := public.finalise_delivery_cost(pg_temp.u('delivery'), pg_temp.u('good'), 9, 'invoice');
  if (r->>'lots_finalised')::int <> 0 or (r->>'draws_settled')::int <> 0 then raise exception 'T3: settled twice: %', r; end if;
  select sum(difference) into owed from public.inventory_lot_draw_settlements where inventory_id = pg_temp.u('good');
  if owed is distinct from -2 then raise exception 'T3: the sold bottles owe %, not 2 x (9 - 10)', owed; end if;
end $$;

-- T4: the move is not a receipt: no ledger row of it names the delivery.
do $$ begin
  if exists (select 1 from public.inventory_transactions
              where inventory_id = pg_temp.u('good') and delivery_id is not null) then
    raise exception 'T4: a transfer booked bottles onto the delivery';
  end if;
end $$;

-- T5: the moved part is still older than the newer lot, so it is drawn first.
do $$ begin
  perform public.apply_stock_movement(p_inventory_id => pg_temp.u('good'), p_stock_state => 'live', p_delta => -12,
    p_transaction_type => 'sale', p_source => 'pos', p_restaurant_id => pg_temp.u('house'));
  if (select qty from public.inventory_lots where id = pg_temp.u('newer')) <> 6 then
    raise exception 'T5: the newer lot was drawn before the older part that had moved';
  end if;
end $$;

rollback;
