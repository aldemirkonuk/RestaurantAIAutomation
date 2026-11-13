-- A recipe sale books what it takes off the shelf (inventory r28 audit, gap 1,
-- slice 3 of 4). Slice 1 (#1396) is the planner, apps/api-gateway/src/pos-hub/
-- recipe-draw.ts. Slice 2 (#1421) lets a till button name its drink recipe.
-- Slice 4 wires the till to these two functions. Until it lands nothing calls
-- them, and no sale moves differently.
--
-- WHAT THE HOUSE SEES GO WRONG TODAY. A till line moves stock only when it is
-- a wine mapped to one shelf item. A Negroni sells and the gin, Campari and
-- vermouth stay on the book, so "Used a day", "Days left" and below-par move
-- only when someone counts.
--
-- THE SPLIT. The gateway plans (recipe-draw.ts: which goods, how much of
-- each, exact to a millionth of a base unit, or why the whole line waits).
-- The database does only what needs the lock: it re-checks each good's house
-- and unit, turns the exact draw into whole ledger units with a carried
-- remainder per good, checks the shelf holds it, books it, and records what
-- it booked so a void gives back exactly that. There is one planner, not a
-- TypeScript one and a PL/pgSQL one that can drift apart. What both sides
-- must agree on (the route table and the settle arithmetic) is two small
-- functions here, and supabase/tests/20271020100000_..._test.sql holds the
-- case tables that recipe-draw.parity.spec.ts feeds to the TypeScript side.
--
-- INVARIANTS (written before the code; each has a case in the test file):
--   W1 Conservation. For each house, good, via and base unit:
--      (units booked - units given back) * one unit + carry
--        = the exact draws of the sales still standing.
--      Every recipe_draws row states it for itself (CHECK recipe_draws_settled
--      and recipe_draws_void_settled), so a row that breaks it cannot be written.
--   W2 0 <= carry < one ledger unit, after every write.
--   W3 All or nothing. A call books every draw it names or none: a wait or a
--      short shelf returns before anything is written, and a refusal raises.
--   W4 Once. A sale key that has booked returns 'replay' and books nothing;
--      a voided sale returns 'replay' and gives back nothing.
--   W5 House. Every good must be p_restaurant's, under its row lock. Otherwise
--      42501 and nothing is written (ADR 0141's sentence).
--   W6 Unit under the lock. The via and unit the plan was made with must be
--      what the good's uom gives now; if the good's unit changed in between,
--      the line waits ('changed') rather than booking grams as kilograms.
--   W7 A void gives back what its sale booked. When nothing drew the same good
--      in between, it returns exactly the sale's units and puts the carry back.
--      When something did, it can differ by one unit, and W1 still holds. The
--      recipe is never read again: only the recorded exact draw is (I3).
--   W8 A void of a sale that never booked (it waited, or never arrived) gives
--      back nothing and says so ('nothing_booked').
--   W9 Draws of one good run one at a time: every writer here locks the goods
--      it names in id order, the order apply_stock_movement and
--      record_glass_pour then lock them in again.
--
-- THE CALLS (the session's, under the 2026-11-07 /goal), with the rejected
-- alternatives:
--   * The plan crosses as data; the database does not re-plan. Rejected: the
--     slice-1 brief's "re-read the version and items and apply route+settle
--     in SQL" — a second planner in PL/pgSQL, and recipe_versions lives on an
--     unmerged chain (#863), so this file could not stand on main.
--   * A shelf that cannot cover the draw returns 'short' and books nothing.
--     Rejected: letting apply_stock_movement raise mid-loop (the caller sees
--     an error, not which good was short), and clamping to what is there
--     (breaks W1).
--   * A void of a poured draw puts the ml back in the good's open container
--     and turns whole bottles back into sealed ones. Rejected: returning a
--     whole bottle per voided pour (B19's error, which ADR 0011 records for
--     the wine path and this path need not repeat), and leaving pours
--     un-voidable.
--   * The carry is keyed by (house, good, via, base unit). A good whose unit
--     moves from g to kg keeps its carry (both are mg); one that moves to a
--     different measure starts a new row and the old one stays still.
--
-- NOT HERE: who calls it (slice 4), dishes (they join once their recipe
-- shapes land), and a single pour larger than the good's whole stock, which
-- returns 'short' like any other.
--
-- Version: past every migration on main and on every open PR at writing
-- (newest seen: 20271015100000_a_till_button_names_its_drink_recipe, #1421).

-- ---------------------------------------------------------------------------
-- 1. The carried remainder, one row per good and measure
-- ---------------------------------------------------------------------------
create table public.recipe_draw_carry (
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  inventory_id  uuid not null references public.restaurant_inventory(id) on delete cascade,
  via           text not null check (via in ('book', 'pour')),
  base_unit     text not null check (base_unit in ('ml10', 'mg', 'each_milli')),
  carry_micro   bigint not null default 0 check (carry_micro >= 0),
  updated_at    timestamptz not null default now(),
  primary key (restaurant_id, inventory_id, via, base_unit)
);
comment on table public.recipe_draw_carry is
  'What recipe sales have drawn from a good but not yet booked, in millionths of the recipe''s base unit (tenths of a ml, mg, or thousandths of an each). Always under one ledger unit after a write. Written only by record_recipe_draw and reverse_recipe_draw, under the good''s row lock.';

-- ---------------------------------------------------------------------------
-- 2. What each sale booked, so its void can give back exactly that
-- ---------------------------------------------------------------------------
create table public.recipe_draws (
  draw_key       text primary key check (btrim(draw_key) <> ''),
  sale_key       text not null check (btrim(sale_key) <> ''),
  restaurant_id  uuid not null references public.restaurants(id) on delete cascade,
  inventory_id   uuid not null references public.restaurant_inventory(id) on delete cascade,
  via            text not null check (via in ('book', 'pour')),
  base_unit      text not null check (base_unit in ('ml10', 'mg', 'each_milli')),
  base_per_unit  bigint not null check (base_per_unit > 0),
  exact_micro    bigint not null check (exact_micro >= 0),
  carry_in       bigint not null check (carry_in >= 0),
  carry_out      bigint not null check (carry_out >= 0),
  units          bigint not null check (units >= 0),
  version_id     uuid not null,
  cocktail_id    uuid references public.cocktails(id) on delete set null,
  occurred_at    timestamptz,
  created_at     timestamptz not null default now(),
  voided_at      timestamptz,
  units_returned bigint check (units_returned >= 0),
  void_carry_in  bigint check (void_carry_in >= 0),
  void_carry_out bigint check (void_carry_out >= 0),
  -- W1/W2 for the sale: whole units plus what is carried = what came in.
  constraint recipe_draws_settled check (
    units * base_per_unit * 1000000 + carry_out = carry_in + exact_micro
    and carry_out < base_per_unit * 1000000),
  -- A void states all three of its figures, or none.
  constraint recipe_draws_void_whole check (
    (voided_at is null) = (units_returned is null)
    and (voided_at is null) = (void_carry_in is null)
    and (voided_at is null) = (void_carry_out is null)),
  -- W1/W2 for the void: the exact draw leaves the carry, the units come back.
  constraint recipe_draws_void_settled check (
    voided_at is null
    or (void_carry_out + exact_micro = void_carry_in + units_returned * base_per_unit * 1000000
        and void_carry_out < base_per_unit * 1000000))
);
create index recipe_draws_sale_idx on public.recipe_draws (restaurant_id, sale_key);
comment on table public.recipe_draws is
  'One row per good a recipe sale drew: the exact draw, the whole units booked, the carry before and after, and the recipe version sold. version_id names a recipe_versions row (append-only, ADR 0360) without a foreign key, so this table stands on main before the recipes chain lands. A void fills voided_at, units_returned and its carry figures. Written only by record_recipe_draw and reverse_recipe_draw.';
comment on column public.recipe_draws.draw_key is
  'sale_key || '':r:'' || inventory_id || '':'' || via, the drawKey of recipe-draw.ts (I4). It is the ledger''s idempotency key for a booked draw; the void''s is draw_key || '':void''.';

-- ---------------------------------------------------------------------------
-- 3. The two shared pieces: how a measure reaches a good's unit, and settle
-- ---------------------------------------------------------------------------

-- recipe-draw.ts route(), case for case (parity cases R* in the test file).
create function public.recipe_draw_route(
  p_base text, p_uom text, p_bottle_ml integer,
  out via text, out base_per_unit bigint, out wait text)
language plpgsql immutable set search_path = public, pg_temp as $$
begin
  if p_uom is null or p_uom = '' then wait := 'no_unit'; return; end if;
  if p_base = 'ml10' then
    if p_uom = 'ml' then via := 'book'; base_per_unit := 10; return; end if;
    if p_uom = 'l' then via := 'book'; base_per_unit := 10000; return; end if;
    if p_uom in ('bottle', 'keg') then
      if p_bottle_ml is not null and p_bottle_ml > 0 then
        via := 'pour'; base_per_unit := 10;
      else
        wait := 'no_container_size';
      end if;
      return;
    end if;
    wait := 'measure_mismatch'; return;
  end if;
  if p_base = 'mg' then
    if p_uom = 'mg' then via := 'book'; base_per_unit := 1; return; end if;
    if p_uom = 'g' then via := 'book'; base_per_unit := 1000; return; end if;
    if p_uom = 'kg' then via := 'book'; base_per_unit := 1000000; return; end if;
    wait := 'measure_mismatch'; return;
  end if;
  if p_base = 'each_milli' then
    if p_uom in ('each', 'bottle', 'case', 'keg', 'pack', 'glass', 'shot') then
      via := 'book'; base_per_unit := 1000; return;
    end if;
    wait := 'measure_mismatch'; return;
  end if;
  wait := 'measure_mismatch';
end $$;

-- recipe-draw.ts settle() (parity cases S*): whole units, and the remainder.
create function public.recipe_draw_settle(
  p_exact_micro bigint, p_base_per_unit bigint, p_carry_in bigint,
  out units bigint, out carry_out bigint)
language plpgsql immutable set search_path = public, pg_temp as $$
declare v_unit bigint; v_total bigint;
begin
  if p_exact_micro is null or p_base_per_unit is null or p_carry_in is null
     or p_exact_micro < 0 or p_carry_in < 0 or p_base_per_unit <= 0 then
    raise exception 'recipe_draw_settle takes a draw, a unit and a carry that are not negative'
      using errcode = '22023';
  end if;
  v_unit := p_base_per_unit * 1000000;
  v_total := p_carry_in + p_exact_micro;
  units := v_total / v_unit;
  carry_out := v_total % v_unit;
end $$;

-- recipe-draw.ts unsettle() (parity cases U*): what a void gives back (W7).
create function public.recipe_draw_unsettle(
  p_exact_micro bigint, p_base_per_unit bigint, p_carry_in bigint,
  out units bigint, out carry_out bigint)
language plpgsql immutable set search_path = public, pg_temp as $$
declare v_unit bigint; v_owed bigint;
begin
  if p_exact_micro is null or p_base_per_unit is null or p_carry_in is null
     or p_exact_micro < 0 or p_carry_in < 0 or p_base_per_unit <= 0 then
    raise exception 'recipe_draw_unsettle takes a draw, a unit and a carry that are not negative'
      using errcode = '22023';
  end if;
  v_unit := p_base_per_unit * 1000000;
  if p_exact_micro <= p_carry_in then
    units := 0; carry_out := p_carry_in - p_exact_micro; return;
  end if;
  v_owed := p_exact_micro - p_carry_in;
  units := (v_owed + v_unit - 1) / v_unit;
  carry_out := units * v_unit - v_owed;
end $$;

-- ---------------------------------------------------------------------------
-- 4. record_recipe_draw: book one till line's plan
-- ---------------------------------------------------------------------------
-- p_draws: [{inventory_id, via, base_unit, base_per_unit, exact_micro}], the
-- drawArgs() of recipe-draw.ts. The two big integers travel as strings so no
-- JSON number rounds them.
--
-- Returns {status}:
--   booked  {version_id, draws:[{inventory_id, via, units, carry_out}]}
--   replay  {draws}         the sale key has booked already (W4)
--   wait    {waits:[{inventory_id, reason}]}  removed, no_unit, measure_mismatch,
--           no_container_size, or changed (W6); nothing written
--   short   {short:[{inventory_id, via, need, have}]}  nothing written (W3)
-- Raises RDR00 on a malformed call and 42501 on another house's good (W5).
create function public.record_recipe_draw(
  p_restaurant uuid,
  p_sale_key text,
  p_version_id uuid,
  p_cocktail_id uuid,
  p_draws jsonb,
  p_occurred_at timestamptz default null,
  p_reason text default null
) returns jsonb
language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  v_d jsonb;
  v_i integer;
  v_id uuid;
  v_key text;
  v_keys text[] := '{}';
  v_ids uuid[] := '{}';
  v_item record;
  v_route record;
  v_settled record;
  v_exact bigint;
  v_bpu bigint;
  v_carry bigint;
  v_have bigint;
  v_txn uuid;
  v_plan jsonb := '[]'::jsonb;
  v_waits jsonb := '[]'::jsonb;
  v_short jsonb := '[]'::jsonb;
  v_out jsonb := '[]'::jsonb;
  v_reason text := coalesce(nullif(btrim(p_reason), ''), 'recipe sale');
begin
  if p_restaurant is null then
    raise exception 'record_recipe_draw: a draw names the house it is for.' using errcode = 'RDR00';
  end if;
  if p_sale_key is null or btrim(p_sale_key) = '' then
    raise exception 'record_recipe_draw: a draw needs the sale''s key.' using errcode = 'RDR00';
  end if;
  if p_version_id is null then
    raise exception 'record_recipe_draw: a draw names the recipe version it sold.' using errcode = 'RDR00';
  end if;
  if p_draws is null or jsonb_typeof(p_draws) <> 'array' or jsonb_array_length(p_draws) = 0 then
    raise exception 'record_recipe_draw: a draw names at least one good.' using errcode = 'RDR00';
  end if;
  if jsonb_array_length(p_draws) > 40 then
    raise exception 'record_recipe_draw: a recipe draws at most 40 goods.' using errcode = 'RDR00';
  end if;

  -- Shape, and one key per good and via (I4).
  for v_d, v_i in select e, o::integer from jsonb_array_elements(p_draws) with ordinality as t(e, o) loop
    if jsonb_typeof(v_d -> 'inventory_id') is distinct from 'string'
       or (v_d ->> 'inventory_id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      raise exception 'record_recipe_draw: draw % names no good.', v_i using errcode = 'RDR00';
    end if;
    if (v_d ->> 'via') is null or (v_d ->> 'via') not in ('book', 'pour') then
      raise exception 'record_recipe_draw: draw % is neither booked nor poured.', v_i using errcode = 'RDR00';
    end if;
    if (v_d ->> 'base_unit') is null or (v_d ->> 'base_unit') not in ('ml10', 'mg', 'each_milli') then
      raise exception 'record_recipe_draw: draw % has no recipe measure.', v_i using errcode = 'RDR00';
    end if;
    if jsonb_typeof(v_d -> 'base_per_unit') is distinct from 'string'
       or (v_d ->> 'base_per_unit') !~ '^[1-9][0-9]{0,11}$' then
      raise exception 'record_recipe_draw: draw % has no unit size.', v_i using errcode = 'RDR00';
    end if;
    if jsonb_typeof(v_d -> 'exact_micro') is distinct from 'string'
       or (v_d ->> 'exact_micro') !~ '^(0|[1-9][0-9]{0,17})$' then
      raise exception 'record_recipe_draw: draw % has no amount.', v_i using errcode = 'RDR00';
    end if;
    v_id := (v_d ->> 'inventory_id')::uuid;
    v_key := p_sale_key || ':r:' || v_id::text || ':' || (v_d ->> 'via');
    if v_key = any(v_keys) then
      raise exception 'record_recipe_draw: draw % names a good the line already draws.', v_i using errcode = 'RDR00';
    end if;
    v_keys := v_keys || v_key;
    v_ids := v_ids || v_id;
  end loop;

  -- W9: lock the goods in id order before anything is read.
  perform 1 from public.restaurant_inventory ri where ri.id = any(v_ids) order by ri.id for update;

  -- W4: a sale books once. Read under the locks, so a second call with this
  -- key waits for the first and then sees what it booked.
  if exists (select 1 from public.recipe_draws r
              where r.restaurant_id = p_restaurant and r.sale_key = p_sale_key) then
    return jsonb_build_object('status', 'replay', 'draws', (
      select jsonb_agg(jsonb_build_object('inventory_id', r.inventory_id, 'via', r.via,
                                          'units', r.units, 'carry_out', r.carry_out::text)
                       order by r.draw_key)
        from public.recipe_draws r
       where r.restaurant_id = p_restaurant and r.sale_key = p_sale_key));
  end if;

  -- W5 and W6, under the locks. Nothing is written in this loop.
  for v_d in select e from jsonb_array_elements(p_draws) as t(e) loop
    v_id := (v_d ->> 'inventory_id')::uuid;
    select ri.id, ri.restaurant_id, ri.uom, ri.bottle_size_ml, ri.deleted_at
      into v_item from public.restaurant_inventory ri where ri.id = v_id;
    if v_item.id is null or v_item.restaurant_id is distinct from p_restaurant then
      raise exception
        'record_recipe_draw: item % is not an item of restaurant %, so nothing was drawn and no ledger row was written. A stock movement names the house it is for, and this one does not match the item.',
        v_id, p_restaurant
        using errcode = '42501';
    end if;
    if v_item.deleted_at is not null then
      v_waits := v_waits || jsonb_build_object('inventory_id', v_id, 'reason', 'removed');
      continue;
    end if;
    select * into v_route from public.recipe_draw_route(v_d ->> 'base_unit', v_item.uom, v_item.bottle_size_ml);
    if v_route.wait is not null then
      v_waits := v_waits || jsonb_build_object('inventory_id', v_id, 'reason', v_route.wait);
    elsif v_route.via <> (v_d ->> 'via') or v_route.base_per_unit <> (v_d ->> 'base_per_unit')::bigint then
      v_waits := v_waits || jsonb_build_object('inventory_id', v_id, 'reason', 'changed');
    end if;
  end loop;
  if jsonb_array_length(v_waits) > 0 then
    return jsonb_build_object('status', 'wait', 'waits', v_waits);
  end if;

  -- Settle each draw and check the shelf covers it (W2, W3). Still nothing written.
  for v_d in select e from jsonb_array_elements(p_draws) as t(e) loop
    v_id := (v_d ->> 'inventory_id')::uuid;
    v_exact := (v_d ->> 'exact_micro')::bigint;
    v_bpu := (v_d ->> 'base_per_unit')::bigint;
    select c.carry_micro into v_carry from public.recipe_draw_carry c
     where c.restaurant_id = p_restaurant and c.inventory_id = v_id
       and c.via = (v_d ->> 'via') and c.base_unit = (v_d ->> 'base_unit');
    v_carry := coalesce(v_carry, 0);
    select * into v_settled from public.recipe_draw_settle(v_exact, v_bpu, v_carry);
    if v_settled.units > 2147483647 then
      raise exception 'record_recipe_draw: the draw of item % is too large to book.', v_id using errcode = 'RDR00';
    end if;
    if v_settled.units > 0 then
      if (v_d ->> 'via') = 'book' then
        select coalesce(sum(l.qty), 0) into v_have from public.inventory_lots l
         where l.inventory_id = v_id and l.stock_state = 'live';
      else
        select coalesce(sum(l.open_bottle_ml), 0) + coalesce(sum(l.qty), 0)::bigint * ri.bottle_size_ml
          into v_have
          from public.restaurant_inventory ri
          left join public.inventory_lots l on l.inventory_id = ri.id and l.stock_state = 'live'
         where ri.id = v_id
         group by ri.bottle_size_ml;
      end if;
      if v_have < v_settled.units then
        v_short := v_short || jsonb_build_object('inventory_id', v_id, 'via', v_d ->> 'via',
                                                 'need', v_settled.units, 'have', v_have);
      end if;
    end if;
    v_plan := v_plan || jsonb_build_object(
      'inventory_id', v_id, 'via', v_d ->> 'via', 'base_unit', v_d ->> 'base_unit',
      'base_per_unit', v_bpu::text, 'exact_micro', v_exact::text, 'carry_in', v_carry::text,
      'units', v_settled.units::text, 'carry_out', v_settled.carry_out::text,
      'key', p_sale_key || ':r:' || v_id::text || ':' || (v_d ->> 'via'));
    v_carry := null;
  end loop;
  if jsonb_array_length(v_short) > 0 then
    return jsonb_build_object('status', 'short', 'short', v_short);
  end if;

  -- Write: the movement, the carry, the record.
  for v_d in select e from jsonb_array_elements(v_plan) as t(e) loop
    v_id := (v_d ->> 'inventory_id')::uuid;
    if (v_d ->> 'units')::bigint > 0 then
      if (v_d ->> 'via') = 'book' then
        v_txn := public.apply_stock_movement(
          p_inventory_id => v_id,
          p_stock_state => 'live',
          p_delta => -((v_d ->> 'units')::integer),
          p_transaction_type => 'sale',
          p_source => 'pos',
          p_reason => v_reason,
          p_idempotency_key => v_d ->> 'key',
          p_metadata => jsonb_build_object('recipe_version_id', p_version_id, 'cocktail_id', p_cocktail_id,
                                           'sale_key', p_sale_key, 'exact_micro', v_d ->> 'exact_micro'),
          p_restaurant_id => p_restaurant,
          p_occurred_at => p_occurred_at);
      else
        perform public.record_glass_pour(
          p_inventory_id => v_id,
          p_pours => 1,
          p_pour_ml => (v_d ->> 'units')::integer,
          p_source => 'pos',
          p_reason => v_reason,
          p_idempotency_key => v_d ->> 'key',
          p_occurred_at => p_occurred_at);
      end if;
    end if;
    insert into public.recipe_draw_carry as c (restaurant_id, inventory_id, via, base_unit, carry_micro)
    values (p_restaurant, v_id, v_d ->> 'via', v_d ->> 'base_unit', (v_d ->> 'carry_out')::bigint)
    on conflict (restaurant_id, inventory_id, via, base_unit)
      do update set carry_micro = excluded.carry_micro, updated_at = now();
    insert into public.recipe_draws
      (draw_key, sale_key, restaurant_id, inventory_id, via, base_unit, base_per_unit,
       exact_micro, carry_in, carry_out, units, version_id, cocktail_id, occurred_at)
    values
      (v_d ->> 'key', p_sale_key, p_restaurant, v_id, v_d ->> 'via', v_d ->> 'base_unit',
       (v_d ->> 'base_per_unit')::bigint, (v_d ->> 'exact_micro')::bigint, (v_d ->> 'carry_in')::bigint,
       (v_d ->> 'carry_out')::bigint, (v_d ->> 'units')::bigint, p_version_id, p_cocktail_id,
       least(coalesce(p_occurred_at, now()), now()));
    v_out := v_out || jsonb_build_object('inventory_id', v_id, 'via', v_d ->> 'via',
                                         'units', (v_d ->> 'units')::bigint, 'carry_out', v_d ->> 'carry_out');
  end loop;

  return jsonb_build_object('status', 'booked', 'version_id', p_version_id, 'draws', v_out);
end $$;

-- ---------------------------------------------------------------------------
-- 5. reverse_recipe_draw: a void gives back what its sale booked
-- ---------------------------------------------------------------------------
-- Returns {status}:
--   returned        {draws:[{inventory_id, via, units}]}
--   replay          every draw of this sale was given back already (W4)
--   nothing_booked  this house never booked this sale key (W8)
--   wait            {waits:[{inventory_id, reason}]}: a poured good has no lot
--                   or no container size to take the ml back; nothing written
create function public.reverse_recipe_draw(
  p_restaurant uuid,
  p_sale_key text,
  p_occurred_at timestamptz default null,
  p_reason text default null
) returns jsonb
language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  v_ids uuid[];
  v_r record;
  v_carry bigint;
  v_back record;
  v_item record;
  v_lot record;
  v_plan jsonb := '[]'::jsonb;
  v_waits jsonb := '[]'::jsonb;
  v_out jsonb := '[]'::jsonb;
  v_d jsonb;
  v_units bigint;
  v_open bigint;
  v_restored bigint;
  v_before integer;
  v_reason text := coalesce(nullif(btrim(p_reason), ''), 'recipe sale voided');
begin
  if p_restaurant is null then
    raise exception 'reverse_recipe_draw: a void names the house it is for.' using errcode = 'RDR00';
  end if;
  if p_sale_key is null or btrim(p_sale_key) = '' then
    raise exception 'reverse_recipe_draw: a void needs the sale''s key.' using errcode = 'RDR00';
  end if;

  select array_agg(distinct r.inventory_id) into v_ids from public.recipe_draws r
   where r.restaurant_id = p_restaurant and r.sale_key = p_sale_key;
  if v_ids is null then
    return jsonb_build_object('status', 'nothing_booked');
  end if;

  -- W9, then W4 under the locks.
  perform 1 from public.restaurant_inventory ri where ri.id = any(v_ids) order by ri.id for update;
  if not exists (select 1 from public.recipe_draws r
                  where r.restaurant_id = p_restaurant and r.sale_key = p_sale_key and r.voided_at is null) then
    return jsonb_build_object('status', 'replay');
  end if;

  -- Work out every give-back before writing any (W3).
  for v_r in select * from public.recipe_draws r
              where r.restaurant_id = p_restaurant and r.sale_key = p_sale_key and r.voided_at is null
              order by r.draw_key loop
    select c.carry_micro into v_carry from public.recipe_draw_carry c
     where c.restaurant_id = p_restaurant and c.inventory_id = v_r.inventory_id
       and c.via = v_r.via and c.base_unit = v_r.base_unit;
    v_carry := coalesce(v_carry, 0);
    select * into v_back from public.recipe_draw_unsettle(v_r.exact_micro, v_r.base_per_unit, v_carry);
    if v_back.units > 2147483647 then
      raise exception 'reverse_recipe_draw: the draw of item % is too large to give back.', v_r.inventory_id
        using errcode = 'RDR00';
    end if;
    if v_r.via = 'pour' and v_back.units > 0 then
      select ri.bottle_size_ml into v_item from public.restaurant_inventory ri where ri.id = v_r.inventory_id;
      if v_item.bottle_size_ml is null or v_item.bottle_size_ml <= 0 then
        v_waits := v_waits || jsonb_build_object('inventory_id', v_r.inventory_id, 'reason', 'no_container_size');
      elsif not exists (select 1 from public.inventory_lots l
                         where l.inventory_id = v_r.inventory_id and l.stock_state = 'live') then
        v_waits := v_waits || jsonb_build_object('inventory_id', v_r.inventory_id, 'reason', 'no_lot');
      end if;
    end if;
    v_plan := v_plan || jsonb_build_object(
      'key', v_r.draw_key, 'inventory_id', v_r.inventory_id, 'via', v_r.via, 'base_unit', v_r.base_unit,
      'units', v_back.units::text, 'carry_in', v_carry::text, 'carry_out', v_back.carry_out::text);
    v_carry := null;
  end loop;
  if jsonb_array_length(v_waits) > 0 then
    return jsonb_build_object('status', 'wait', 'waits', v_waits);
  end if;

  for v_d in select e from jsonb_array_elements(v_plan) as t(e) loop
    v_units := (v_d ->> 'units')::bigint;
    if v_units > 0 and (v_d ->> 'via') = 'book' then
      perform public.apply_stock_movement(
        p_inventory_id => (v_d ->> 'inventory_id')::uuid,
        p_stock_state => 'live',
        p_delta => v_units::integer,
        p_transaction_type => 'return',
        p_source => 'pos',
        p_reason => v_reason,
        p_idempotency_key => (v_d ->> 'key') || ':void',
        p_metadata => jsonb_build_object('sale_key', p_sale_key, 'voids', v_d ->> 'key'),
        p_restaurant_id => p_restaurant,
        p_occurred_at => p_occurred_at);
    elsif v_units > 0 then
      -- The ml go back into the good's open container: the newest lot that
      -- has one open, else the newest lot. Every full bottle's worth turns
      -- back into a sealed bottle. One 'return' row says how many.
      select ri.restaurant_id, ri.master_wine_id, ri.bottle_size_ml into v_item
        from public.restaurant_inventory ri where ri.id = (v_d ->> 'inventory_id')::uuid;
      perform 1 from public.inventory_lots l
       where l.inventory_id = (v_d ->> 'inventory_id')::uuid and l.stock_state = 'live' for update;
      select l.id, l.open_bottle_ml into v_lot from public.inventory_lots l
       where l.inventory_id = (v_d ->> 'inventory_id')::uuid and l.stock_state = 'live'
       order by (l.open_bottle_ml > 0) desc, l.received_at desc, l.created_at desc, l.id desc
       limit 1;
      select coalesce(sum(l.qty), 0) into v_before from public.inventory_lots l
       where l.inventory_id = (v_d ->> 'inventory_id')::uuid and l.stock_state = 'live';
      v_open := v_lot.open_bottle_ml::bigint + v_units;
      v_restored := v_open / v_item.bottle_size_ml;
      v_open := v_open % v_item.bottle_size_ml;
      update public.inventory_lots
         set qty = qty + v_restored::integer, open_bottle_ml = v_open::integer, updated_at = now()
       where id = v_lot.id;
      if v_restored > 0 then
        insert into public.inventory_transactions
          (restaurant_id, inventory_id, wine_id, transaction_type, source, quantity_change, quantity_before,
           quantity_after, stock_type, performed_by_type, reason, idempotency_key, metadata, transaction_date)
        values
          (v_item.restaurant_id, (v_d ->> 'inventory_id')::uuid, v_item.master_wine_id, 'return', 'pos',
           v_restored::integer, v_before, v_before + v_restored::integer, 'live', 'system', v_reason,
           (v_d ->> 'key') || ':void',
           jsonb_build_object('sale_key', p_sale_key, 'voids', v_d ->> 'key',
                              'ml_returned', v_units, 'bottles_restored', v_restored),
           least(coalesce(p_occurred_at, now()), now()));
      end if;
    end if;
    update public.recipe_draw_carry c set carry_micro = (v_d ->> 'carry_out')::bigint, updated_at = now()
     where c.restaurant_id = p_restaurant and c.inventory_id = (v_d ->> 'inventory_id')::uuid
       and c.via = (v_d ->> 'via') and c.base_unit = (v_d ->> 'base_unit');
    update public.recipe_draws r
       set voided_at = now(), units_returned = v_units,
           void_carry_in = (v_d ->> 'carry_in')::bigint, void_carry_out = (v_d ->> 'carry_out')::bigint
     where r.draw_key = (v_d ->> 'key');
    v_out := v_out || jsonb_build_object('inventory_id', (v_d ->> 'inventory_id')::uuid,
                                         'via', v_d ->> 'via', 'units', v_units);
  end loop;

  return jsonb_build_object('status', 'returned', 'draws', v_out);
end $$;

-- ---------------------------------------------------------------------------
-- 6. Grants and RLS. The gateway calls these with service_role; clients hold
--    no grant on the tables or the functions (OD-72; check_new_tables_are_locked_down).
-- ---------------------------------------------------------------------------
alter table public.recipe_draw_carry enable row level security;
alter table public.recipe_draws enable row level security;
revoke all on public.recipe_draw_carry from anon, authenticated;
revoke all on public.recipe_draws from anon, authenticated;
grant all on public.recipe_draw_carry, public.recipe_draws to service_role;
create policy recipe_draw_carry_service_role on public.recipe_draw_carry
  for all to service_role using (true) with check (true);
create policy recipe_draws_service_role on public.recipe_draws
  for all to service_role using (true) with check (true);

revoke all on function public.recipe_draw_route(text, text, integer) from public, anon, authenticated;
revoke all on function public.recipe_draw_settle(bigint, bigint, bigint) from public, anon, authenticated;
revoke all on function public.recipe_draw_unsettle(bigint, bigint, bigint) from public, anon, authenticated;
revoke all on function public.record_recipe_draw(uuid, text, uuid, uuid, jsonb, timestamptz, text)
  from public, anon, authenticated;
revoke all on function public.reverse_recipe_draw(uuid, text, timestamptz, text) from public, anon, authenticated;
grant execute on function public.recipe_draw_route(text, text, integer) to service_role;
grant execute on function public.recipe_draw_settle(bigint, bigint, bigint) to service_role;
grant execute on function public.recipe_draw_unsettle(bigint, bigint, bigint) to service_role;
grant execute on function public.record_recipe_draw(uuid, text, uuid, uuid, jsonb, timestamptz, text) to service_role;
grant execute on function public.reverse_recipe_draw(uuid, text, timestamptz, text) to service_role;
