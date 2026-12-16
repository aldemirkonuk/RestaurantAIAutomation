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
-- 3. goods_reference_columns(): every public column that can name a good, read
--    from the catalogue when called, and what a row there means. 'use' keeps
--    the good and is the default. Three are not a use, because nobody in the
--    house did them:
--      - inventory_alert_state ('note'): the low-stock sweep notes every good
--        below its par every two minutes, so every fresh sheet good. The note
--        goes with the good.
--      - pos_catalog_match_proposals ('guess'): the till matcher's proposal.
--        Only an approved or applied one is a link; another one loses its
--        candidate (on delete set null).
--      - menu_price_versions ('price'): the row written when the good was
--        added. Any other reason means its price moved since.
--    A column with no foreign key is found by name. A text wine_id may hold a
--    good's id (wine_location_mappings: put in a storage zone) or a library
--    code; only an equal value counts.
--    supabase/tests/every_column_that_names_a_good_test.sql fails when a new
--    column was given no meaning.
-- 4. take_back_goods_import(): removes a sheet's untouched goods and keeps
--    the others, saying why. Untouched: never counted, no stock, no till item
--    on the good itself (toast_item_guid and the like have no other row), its
--    price not moved, and no 'use' row. master_wine_library is never touched.
--    The ADR 0405 stated cost is a column of the good and goes with it.
--    A sheet is marked as taken back only when something went; otherwise the
--    house can clear the cause and try again within the 7 days. It is taken
--    back once, except for goods that arrived after it: the page can give up
--    on a long sheet while the gateway is still adding them.
--    Concurrency: the import row and the candidate goods are locked FOR
--    UPDATE (goods in id order). A row inserted meanwhile under a foreign key
--    waits for FOR KEY SHARE and then fails; a column with no foreign key
--    gets that lock from a_taken_back_good_stays_gone.
-- 5. recent_goods_imports(): the house's sheets of the last 7 days, so a
--    sheet can be found after its page is gone.

create table public.goods_imports (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  actor_user_id uuid,
  file_name text,
  created_at timestamptz not null default now(),
  taken_back_at timestamptz,
  taken_back_by uuid,
  removed_goods uuid[] not null default '{}'
);

comment on table public.goods_imports is
  'r115 (DD-r114-21): one row per sheet of goods a house brought in (createOnly bulk create). Gateway-only (RLS on, no policies). taken_back_at, taken_back_by and removed_goods are written only by a take_back_goods_import call that removed something.';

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

create or replace function public.goods_reference_columns()
returns table (tbl text, col text, typ text, means text)
language sql
stable
set search_path = ''
as $$
  select c.relname::text, a.attname::text, format_type(a.atttypid, null),
         case c.relname when 'inventory_alert_state' then 'note'
                        when 'pos_catalog_match_proposals' then 'guess'
                        when 'menu_price_versions' then 'price'
                        else 'use' end
    from pg_attribute a
    join pg_class c on c.oid = a.attrelid
    join pg_type t on t.oid = a.atttypid
   where c.relnamespace = 'public'::regnamespace
     and c.relkind in ('r', 'p') and not c.relispartition
     and a.attnum > 0 and not a.attisdropped
     and c.relname not in ('restaurant_inventory', 'master_wine_library')
     and (exists (select 1 from pg_constraint k
                    join lateral unnest(k.conkey, k.confkey) as u(child, parent) on u.child = a.attnum
                    join pg_attribute p on p.attrelid = k.confrelid and p.attnum = u.parent
                   where k.contype = 'f' and k.conrelid = a.attrelid and p.attname = 'id'
                     and k.confrelid = 'public.restaurant_inventory'::regclass)
          or (a.atttypid in ('uuid'::regtype, 'uuid[]'::regtype)
              and a.attname ~ '(^|_)(inventory|inventory_item|good|house_item)_ids?$')
          or ((t.typcategory = 'S' or format_type(a.atttypid, null) in ('text[]', 'character varying[]'))
              and a.attname ~ '(^|_)(inventory|inventory_item|good|house_item|wine)_ids?$')
          or (c.relname = 'beverage_identity_candidates' and a.attname = 'subject_id'))
   order by 1, 2
$$;

comment on function public.goods_reference_columns() is
  'r115 (DD-r114-21): every public column that can name a good (restaurant_inventory.id), with or without a foreign key, and what a row there means when its sheet is taken back: use (keeps the good), note / guess / price (the system wrote it, does not keep it).';

revoke all on function public.goods_reference_columns() from public;
revoke all on function public.goods_reference_columns() from anon, authenticated;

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
  v_hits      text[];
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
  if v_imp.taken_back_at is not null and not exists (
       select 1 from public.restaurant_inventory
        where import_id = p_import and created_at > v_imp.taken_back_at) then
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

  -- Counted, holding stock, or linked to a till item on its own row.
  select coalesce(jsonb_object_agg(x.id::text, x.why), '{}'::jsonb)
    into v_why
    from (select id, case when last_counted_at is not null then 'counted'
                          when coalesce(stock_live, 0) <> 0 then 'stock'
                          when coalesce(toast_item_guid, toast_menu_item_id, square_item_id, clover_item_id) is not null
                            then 'till' end as why
            from public.restaurant_inventory where id = any(v_cand)) x
   where x.why is not null;

  -- Its price moved after it was added.
  select v_why || coalesce(jsonb_object_agg(x.id::text, 'on the menu'), '{}'::jsonb)
    into v_why
    from (select distinct v.inventory_id as id
            from public.menu_price_versions v
           where v.inventory_id = any(v_cand)
             and v.reason is distinct from 'set when the wine was added'
             and not (v_why ? v.inventory_id::text)) x;

  -- Anything else that names it (goods_reference_columns; see the header).
  for v_ref in
    select * from public.goods_reference_columns() where means in ('use', 'guess')
  loop
    execute format(
      case when v_ref.typ like '%[]'
           then 'select array_agg(distinct h) from (select unnest(%1$I)::text h from public.%2$I) s where h = any($2)'
           when v_ref.typ = 'uuid'
           then 'select array_agg(distinct %1$I::text) from public.%2$I where %1$I = any($1)'
           else 'select array_agg(distinct %1$I::text) from public.%2$I where %1$I = any($2)' end
        || case when v_ref.means = 'guess' then ' and status not in (''pending'', ''rejected'')' else '' end,
      v_ref.col, v_ref.tbl)
      into v_hits using v_cand, v_cand::text[];
    select v_why || coalesce(jsonb_object_agg(h, v_ref.tbl), '{}'::jsonb)
      into v_why
      from unnest(v_hits) h
     where not (v_why ? h);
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

  -- Nothing went, nothing is marked: the sheet can still be taken back.
  if cardinality(v_removed) > 0 then
    update public.goods_imports
       set taken_back_at = now(), taken_back_by = p_actor, removed_goods = removed_goods || v_removed
     where id = p_import;
  end if;

  return jsonb_build_object('removed', v_out_rem, 'kept', v_out_kept);
end;
$$;

comment on function public.take_back_goods_import(uuid, uuid, uuid) is
  'r115 (DD-r114-21): take back a sheet within 7 days. Removes the goods the sheet created that nothing has touched (never counted, no stock, no till link, no price change, no use row in goods_reference_columns) and keeps the rest with a reason. A sheet from which nothing could be removed is not marked. Returns {removed:[{id,name}], kept:[{id,name,why}]}. Service role only.';

revoke all on function public.take_back_goods_import(uuid, uuid, uuid) from public;
revoke all on function public.take_back_goods_import(uuid, uuid, uuid) from anon, authenticated;
grant execute on function public.take_back_goods_import(uuid, uuid, uuid) to service_role;

create or replace function public.recent_goods_imports(p_restaurant uuid)
returns jsonb
language sql
stable
set search_path = ''
as $$
  -- One jsonb value, so no row cap cuts the list. `goods` is what of the sheet
  -- is still on the house's list; a sheet that made none is not offered.
  -- `open`: it can be taken back (take_back_goods_import's own rule).
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', i.id, 'fileName', i.file_name, 'createdAt', i.created_at,
           'until', i.created_at + interval '7 days', 'goods', g.n, 'names', g.names,
           'takenBackAt', i.taken_back_at, 'removed', cardinality(i.removed_goods),
           'open', i.taken_back_at is null or g.late)
           order by i.created_at desc, i.id), '[]'::jsonb)
    from public.goods_imports i
    cross join lateral (
      select count(*) as n, coalesce(bool_or(x.created_at > i.taken_back_at), false) as late,
             coalesce(jsonb_agg(x.name) filter (where x.at <= 3), '[]'::jsonb) as names
        from (select coalesce(r.wine_name, r.display_name) as name, r.created_at,
                     row_number() over (order by r.created_at, r.id) as at
                from public.restaurant_inventory r
               where r.import_id = i.id and r.restaurant_id = i.restaurant_id
                 and r.is_active is not false) x) g
   where i.restaurant_id = p_restaurant
     and i.created_at >= now() - interval '7 days'
     and (g.n > 0 or i.taken_back_at is not null)
$$;

comment on function public.recent_goods_imports(uuid) is
  'r115 (DD-r114-21): the sheets of goods a house brought in over the last 7 days, newest first, as a jsonb array of {id, fileName, createdAt, until, goods, names (first three), takenBackAt, removed, open}. Service role only.';

revoke all on function public.recent_goods_imports(uuid) from public;
revoke all on function public.recent_goods_imports(uuid) from anon, authenticated;
grant execute on function public.recent_goods_imports(uuid) to service_role;
