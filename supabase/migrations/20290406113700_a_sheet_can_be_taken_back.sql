-- r115 onboarding-r115-2 (DD-r114-21): take back a sheet.
--
-- A house pastes or uploads its own sheet of goods (createOnly bulk create,
-- inventory.service bulkCreateInventoryItems). A wrong sheet (wrong file,
-- wrong columns) left every good it made on the list, to be removed one by
-- one. This lets the house take the sheet back within 7 days, removing only
-- the goods nothing has touched since.
--
-- 1. goods_imports: one row per sheet, house-owned. RLS on, no policies: the
--    gateway (service role) is the only reader and writer.
-- 2. restaurant_inventory.import_id: the sheet that made the good. Stamped
--    only on goods the sheet CREATED (never on a good it skipped).
-- 3. take_back_goods_import(): removes a sheet's untouched goods and keeps
--    every other one, saying why. Untouched means ALL of:
--      - never counted (last_counted_at is null) and no stock (stock_live 0);
--      - no price change since it was added: every menu_price_versions row of
--        the good carries the reason priceOnAdd writes ("set when the wine
--        was added"); any other row means its price moved (menu, person);
--      - ZERO rows in every other table that points at it. Those tables are
--        found at run time, not listed here: each foreign key that references
--        restaurant_inventory, plus every uuid column named *inventory_id,
--        good_id or house_item_id in a public table (ten such columns carry
--        no foreign key today: inventory_events, inventory_transactions,
--        inventory_lot_draws, ...). A reference added later is therefore
--        kept-safe by default: the good is kept, never cascaded.
--    The only rows deleted besides the goods are their create-time
--    menu_price_versions rows (measured on PGlite: the sheet's create path
--    writes nothing else that points at the good). master_wine_library is
--    never touched. The ADR 0405 stated cost is a column of the good, so it
--    goes with it.
--    Concurrency: the import row and the candidate goods are locked FOR
--    UPDATE (goods in id order). A count, lot or mapping inserted meanwhile
--    needs FOR KEY SHARE on the good, so it waits and then fails its foreign
--    key rather than pointing at a deleted good. A loose column (no FK) has
--    no such lock; a write to one in the same instant could be left behind.

create table public.goods_imports (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  actor_user_id uuid,
  file_name text,
  created_at timestamptz not null default now(),
  taken_back_at timestamptz,
  taken_back_by uuid
);

comment on table public.goods_imports is
  'r115 (DD-r114-21): one row per sheet of goods a house brought in (createOnly bulk create). Gateway-only (RLS on, no policies). taken_back_at is set once by take_back_goods_import.';

create index goods_imports_restaurant_created_idx
  on public.goods_imports (restaurant_id, created_at desc);

alter table public.goods_imports enable row level security;
revoke all on table public.goods_imports from anon, authenticated;
grant select, insert, update on table public.goods_imports to service_role;

alter table public.restaurant_inventory
  add column if not exists import_id uuid
    references public.goods_imports(id) on delete set null;

comment on column public.restaurant_inventory.import_id is
  'r115 (DD-r114-21): the sheet (goods_imports) that created this good, null otherwise. Set only on create, never on a good a sheet skipped.';

create index if not exists restaurant_inventory_import_id_idx
  on public.restaurant_inventory (import_id) where import_id is not null;

create or replace function public.take_back_goods_import(
  p_import uuid,
  p_restaurant uuid,
  p_actor uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_imp       record;
  v_cand      uuid[];
  v_ref       record;
  v_hits      uuid[];
  v_why       jsonb := '{}'::jsonb;
  v_removed   uuid[];
  v_out_rem   jsonb;
  v_out_kept  jsonb;
begin
  if p_import is null or p_restaurant is null then
    raise exception 'take_back_goods_import: the sheet and the house are both needed'
      using errcode = '22004';
  end if;

  select * into v_imp from public.goods_imports where id = p_import for update;
  if not found or v_imp.restaurant_id is distinct from p_restaurant then
    raise exception 'take_back_goods_import: no such sheet in this house'
      using errcode = 'P0002';
  end if;
  if v_imp.taken_back_at is not null then
    raise exception 'take_back_goods_import: this sheet was already taken back'
      using errcode = '55000';
  end if;
  if v_imp.created_at < now() - interval '7 days' then
    raise exception 'take_back_goods_import: this sheet is more than 7 days old'
      using errcode = '55000';
  end if;

  -- Lock the sheet's goods (id order, so two takers cannot deadlock).
  perform 1 from public.restaurant_inventory
    where import_id = p_import and restaurant_id = p_restaurant
    order by id for update;
  v_cand := array(
    select id from public.restaurant_inventory
     where import_id = p_import and restaurant_id = p_restaurant
     order by id);

  -- Counted, or holding stock.
  select coalesce(jsonb_object_agg(id::text,
           case when last_counted_at is not null then 'counted' else 'stock' end), '{}'::jsonb)
    into v_why
    from public.restaurant_inventory
   where id = any(v_cand)
     and (last_counted_at is not null or coalesce(stock_live, 0) <> 0);

  -- Its price moved after it was added.
  select v_why || coalesce(jsonb_object_agg(x.id::text, 'on the menu'), '{}'::jsonb)
    into v_why
    from (select distinct v.inventory_id as id
            from public.menu_price_versions v
           where v.inventory_id = any(v_cand)
             and v.reason is distinct from 'set when the wine was added'
             and not (v_why ? v.inventory_id::text)) x;

  -- Anything else that points at it (found at run time; see the header).
  for v_ref in
    select distinct rel.relname as tbl, att.attname as col
      from pg_constraint k
      join pg_class rel on rel.oid = k.conrelid
      join pg_namespace ns on ns.oid = rel.relnamespace
      join lateral unnest(k.conkey, k.confkey) as u(child, parent) on true
      join pg_attribute patt on patt.attrelid = k.confrelid and patt.attnum = u.parent
      join pg_attribute att on att.attrelid = k.conrelid and att.attnum = u.child
     where k.contype = 'f'
       and k.confrelid = 'public.restaurant_inventory'::regclass
       and ns.nspname = 'public'
       and patt.attname = 'id'
       and rel.relname <> 'menu_price_versions'
    union
    select c.relname, a.attname
      from pg_attribute a
      join pg_class c on c.oid = a.attrelid
      join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public'
       and c.relkind in ('r', 'p')
       and a.attnum > 0 and not a.attisdropped
       and a.atttypid = 'uuid'::regtype
       and (a.attname ~ '(^|_)inventory_id$' or a.attname in ('good_id', 'house_item_id'))
       and c.relname <> 'menu_price_versions'
    order by 1, 2
  loop
    execute format(
      'select coalesce(array_agg(distinct %1$I), ''{}'') from public.%2$I where %1$I = any($1)',
      v_ref.col, v_ref.tbl)
      into v_hits using v_cand;
    select v_why || coalesce(jsonb_object_agg(h::text, v_ref.tbl), '{}'::jsonb)
      into v_why
      from unnest(v_hits) h
     where not (v_why ? h::text);
  end loop;

  v_removed := array(select c from unnest(v_cand) c where not (v_why ? c::text) order by c);

  select coalesce(jsonb_agg(jsonb_build_object('id', id,
           'name', coalesce(wine_name, display_name)) order by id), '[]'::jsonb)
    into v_out_rem
    from public.restaurant_inventory where id = any(v_removed);
  select coalesce(jsonb_agg(jsonb_build_object('id', id,
           'name', coalesce(wine_name, display_name), 'why', v_why ->> id::text) order by id), '[]'::jsonb)
    into v_out_kept
    from public.restaurant_inventory where id = any(v_cand) and v_why ? id::text;

  delete from public.menu_price_versions where inventory_id = any(v_removed);
  delete from public.restaurant_inventory where id = any(v_removed) and restaurant_id = p_restaurant;

  update public.goods_imports
     set taken_back_at = now(), taken_back_by = p_actor
   where id = p_import;

  return jsonb_build_object('removed', v_out_rem, 'kept', v_out_kept);
end;
$$;

comment on function public.take_back_goods_import(uuid, uuid, uuid) is
  'r115 (DD-r114-21): take back a sheet within 7 days. Removes the goods the sheet created that nothing has touched (never counted, no stock, no price change, no row anywhere pointing at them, found at run time) and keeps the rest with a reason. Returns {removed:[{id,name}], kept:[{id,name,why}]}. Service role only.';

revoke all on function public.take_back_goods_import(uuid, uuid, uuid) from public;
revoke all on function public.take_back_goods_import(uuid, uuid, uuid) from anon, authenticated;
grant execute on function public.take_back_goods_import(uuid, uuid, uuid) to service_role;
