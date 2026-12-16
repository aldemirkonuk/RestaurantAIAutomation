-- r115 onboarding-r115-2, walked on Postgres 17.6 as a non-superuser: two
-- defects in take_back_goods_import (migration a_sheet_can_be_taken_back).
--
-- 1. THE TAKE-BACK ONLY WORKED FOR ABOUT TWO MINUTES. A sheet's goods arrive
--    with no stock and a par, so v_low_stock_items lists every one of them,
--    and the low-stock sweep (every 2 minutes, low-stock-alerts.service) writes
--    an inventory_alert_state row per good. The take-back read that row as "in
--    use" and kept the good. That row is the sweep's own note of what it has
--    said about the good, not something the house did, so it no longer keeps a
--    good, and it goes with the good it describes. Every other table counts
--    as before.
--
-- 2. A ROW COULD BE LEFT POINTING AT A GOOD THAT WAS GONE. Ten uuid columns
--    name a good with no foreign key (inventory_transactions, pour_events,
--    inventory_lot_draws, ...). A write to one that had not committed yet was
--    invisible to the take-back, and one that arrived during it was accepted
--    afterwards: measured with two sessions, both orders, 8 of 8 orphaned.
--    Each such column now takes the lock a foreign key would take (FOR KEY
--    SHARE on the good), so the two wait for each other: a write that came
--    first is seen and the good is kept; a write that came second is refused
--    (23503) because the sheet remembers which goods it removed.
--
--    Why not real foreign keys: these ledgers may already hold rows whose good
--    is gone (nobody has measured production), and an ON DELETE rule would
--    have to rewrite append-only rows. Why not LOCK TABLE in the take-back: it
--    stops the first order only, and it stops every house's sales meanwhile.
--    The guard is narrow: a good that came from no sheet is only looked up
--    (no lock), and an unknown id that no sheet removed is accepted as today.

alter table public.goods_imports
  add column if not exists removed_goods uuid[] not null default '{}';

comment on column public.goods_imports.removed_goods is
  'The goods take_back_goods_import removed. A later write that names one of them in a column with no foreign key is refused (refuse_a_taken_back_good).';

create index if not exists goods_imports_removed_goods_idx
  on public.goods_imports using gin (removed_goods);

create or replace function public.refuse_a_taken_back_good()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_good  uuid := (to_jsonb(new) ->> tg_argv[0])::uuid;
  v_sheet uuid;
begin
  if v_good is null then return new; end if;
  -- Each statement reads a fresh snapshot (READ COMMITTED), so a good deleted
  -- while FOR KEY SHARE waited is seen as gone, and so is its sheet's list.
  select import_id into v_sheet from public.restaurant_inventory where id = v_good;
  if found then
    if v_sheet is null then return new; end if;
    perform 1 from public.restaurant_inventory where id = v_good for key share;
    if found then return new; end if;
  end if;
  if exists (select 1 from public.goods_imports where removed_goods @> array[v_good]) then
    raise exception 'this good was taken back with the sheet that added it'
      using errcode = '23503', table = tg_table_name, column = tg_argv[0];
  end if;
  return new;
end;
$$;

revoke all on function public.refuse_a_taken_back_good() from public;
revoke all on function public.refuse_a_taken_back_good() from anon, authenticated;

-- One trigger per uuid column that names a good and has no foreign key to it,
-- found the way take_back_goods_import finds them. The supabase/tests file
-- fails when a column added later has none.
do $$
declare r record;
begin
  for r in
    select c.oid::regclass as tbl, a.attname as col
      from pg_attribute a
      join pg_class c on c.oid = a.attrelid
     where c.relnamespace = 'public'::regnamespace
       and c.relkind in ('r', 'p') and not c.relispartition
       and a.attnum > 0 and not a.attisdropped
       and a.atttypid = 'uuid'::regtype
       and (a.attname ~ '(^|_)inventory_id$' or a.attname in ('good_id', 'house_item_id'))
       and not exists (select 1 from pg_constraint k
                        where k.contype = 'f' and k.conrelid = a.attrelid
                          and a.attnum = any(k.conkey)
                          and k.confrelid = 'public.restaurant_inventory'::regclass)
  loop
    execute format(
      'create or replace trigger %3$I before insert or update of %1$I on %2$s
         for each row execute function public.refuse_a_taken_back_good(%1$L)',
      r.col, r.tbl, 'trg_taken_back_' || r.col);
  end loop;
end $$;

-- The body of a_sheet_can_be_taken_back with three lines changed: the sweep's
-- note is not a use, it is deleted with the good, and the sheet records what
-- it removed. Grants are kept by CREATE OR REPLACE.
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
       and c.relname not in ('menu_price_versions', 'inventory_alert_state')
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
  delete from public.inventory_alert_state where inventory_id = any(v_removed);
  delete from public.restaurant_inventory where id = any(v_removed) and restaurant_id = p_restaurant;

  update public.goods_imports
     set taken_back_at = now(), taken_back_by = p_actor, removed_goods = v_removed
   where id = p_import;

  return jsonb_build_object('removed', v_out_rem, 'kept', v_out_kept);
end;
$$;
