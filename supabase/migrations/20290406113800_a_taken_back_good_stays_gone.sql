-- r115 onboarding-r115-2, walked on Postgres 17.6 as a non-superuser: a row
-- could be left pointing at a good that take_back_goods_import (migration
-- a_sheet_can_be_taken_back) had removed.
--
-- A dozen columns name a good with no foreign key (inventory_transactions,
-- pour_events, inventory_lot_draws, menu_items, ...). A write to one that had
-- not committed yet was invisible to the take-back, and one that arrived
-- during it was accepted afterwards: measured with two sessions, both orders,
-- 8 of 8 orphaned. Each such column now takes the lock a foreign key would
-- take (FOR KEY SHARE on the good), so the two wait for each other: a write
-- that came first is seen and the good is kept; a write that came second is
-- refused (23503) because the sheet remembers which goods it removed
-- (goods_imports.removed_goods).
--
-- Why not real foreign keys: these ledgers may already hold rows whose good
-- is gone (nobody has measured production), and an ON DELETE rule would have
-- to rewrite append-only rows. Why not LOCK TABLE in the take-back: it stops
-- the first order only, and it stops every house's sales meanwhile. The guard
-- is narrow: a good that came from no sheet is only looked up (no lock), and
-- an id that no sheet removed, or a text that is no uuid, is accepted as today.
--
-- take_back_goods_import itself is not redefined here: its one body is in
-- a_sheet_can_be_taken_back.

create index if not exists goods_imports_removed_goods_idx
  on public.goods_imports using gin (removed_goods);

create or replace function public.refuse_a_taken_back_good()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_text  text := to_jsonb(new) ->> tg_argv[0];
  v_good  uuid;
  v_sheet uuid;
begin
  -- A text column may hold a library code instead of a good's id.
  if v_text is null or v_text !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then return new; end if;
  v_good := v_text::uuid;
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

-- One trigger per column that names a good and has no foreign key to it:
-- goods_reference_columns(), the list take_back_goods_import reads. The
-- supabase/tests file fails when a column added later has none.
do $$
declare r record;
begin
  for r in
    select format('public.%I', g.tbl)::regclass as tbl, g.col
      from public.goods_reference_columns() g
     where g.typ not like '%[]'
       and not exists (select 1 from pg_constraint k
                         join pg_attribute a on a.attrelid = k.conrelid and a.attnum = any(k.conkey)
                        where k.contype = 'f' and k.conrelid = format('public.%I', g.tbl)::regclass
                          and a.attname = g.col
                          and k.confrelid = 'public.restaurant_inventory'::regclass)
  loop
    execute format(
      'create or replace trigger %3$I before insert or update of %1$I on %2$s
         for each row execute function public.refuse_a_taken_back_good(%1$L)',
      r.col, r.tbl, 'trg_taken_back_' || r.col);
  end loop;
end $$;
