-- onboarding-r113-3: history_item_usage, EXECUTED (the r112 build and review
-- only read it). Builds fixtures in a transaction, asserts the one jsonb value
-- the RPC returns, and rolls back. Privilege reads only, no denied call (the
-- local supabase/postgres 17.6.1.106 image crashes on an EXECUTE denial).
--
-- What the gateway relies on (history-pars.ts foldUsageItems / proposePars):
--   U1 sums are per name AS WRITTEN, trimmed and spaces collapsed; case is NOT
--      folded here ('EFES BİRA 50cl' and 'efes bira 50cl' are two rows: the
--      gateway folds them, in one language, with normItemName).
--   U2 the window is the last 90 days ending at the house's newest history day
--      (not today); D (days) counts days holding any row.
--   U3 another house's rows never enter.
--   U4 a house with no history answers days 0, no days, items [].
--   U5 SECURITY INVOKER; EXECUTE for service_role only.
begin;

insert into public.restaurants (id, name, slug) values
  ('a1111111-1111-1111-1111-111111111111', 'SYNTHETIC Usage A', 'synthetic-usage-a'),
  ('b2222222-2222-2222-2222-222222222222', 'SYNTHETIC Usage B', 'synthetic-usage-b'),
  ('c3333333-3333-3333-3333-333333333333', 'SYNTHETIC Usage C', 'synthetic-usage-c');

-- House A: newest day 2026-11-30; 30 trading days 2026-11-01 .. 2026-11-30.
--   Rioja: 2 a day on all 30 days                  -> sold 60, days_sold 30
--   'EFES BİRA 50cl': 3 a day on 20 days, plus one day written ' EFES   BİRA 50cl '
--                                                  -> one row, sold 63, days_sold 21
--   'efes bira 50cl' lower case on 1 day, qty 1    -> its own row (U1)
--   Rioja 100 days before the last day, qty 500    -> outside the window (U2)
insert into public.pos_sales_history (restaurant_id, sale_date, item_key, item_name, qty)
select 'a1111111-1111-1111-1111-111111111111', d::date, 'r:' || d::date, 'Rioja', 2
from generate_series('2026-11-01'::date, '2026-11-30'::date, interval '1 day') d;
insert into public.pos_sales_history (restaurant_id, sale_date, item_key, item_name, qty)
select 'a1111111-1111-1111-1111-111111111111', d::date, 'e:' || d::date, 'EFES BİRA 50cl', 3
from generate_series('2026-11-01'::date, '2026-11-20'::date, interval '1 day') d;
insert into public.pos_sales_history (restaurant_id, sale_date, item_key, item_name, qty) values
  ('a1111111-1111-1111-1111-111111111111', '2026-11-25', 'e2', ' EFES   BİRA 50cl ', 3),
  ('a1111111-1111-1111-1111-111111111111', '2026-11-26', 'e3', 'efes bira 50cl', 1),
  ('a1111111-1111-1111-1111-111111111111', '2026-08-22', 'old', 'Rioja', 500),
  -- the window's edges: last_day - 90 is out, last_day - 89 is in (90 days).
  ('a1111111-1111-1111-1111-111111111111', '2026-09-01', 'edge-out', 'Edge', 7),
  ('a1111111-1111-1111-1111-111111111111', '2026-09-02', 'edge-in', 'Edge', 1);
-- House B: same names, never counted for A (U3).
insert into public.pos_sales_history (restaurant_id, sale_date, item_key, item_name, qty) values
  ('b2222222-2222-2222-2222-222222222222', '2026-11-30', 'b1', 'Rioja', 999);

do $$
declare
  a jsonb := public.history_item_usage('a1111111-1111-1111-1111-111111111111');
  c jsonb := public.history_item_usage('c3333333-3333-3333-3333-333333333333');
  item jsonb;
  f constant text := 'public.history_item_usage(uuid)';
begin
  raise notice 'house A usage: %', a;

  -- U2: 31 days in the window (30 + the 2026-09-02 edge); 2026-09-01 and the
  -- 2026-08-22 row (100 days back) are not in it.
  if (a->>'days')::int <> 31 then raise exception 'U2: days % <> 31', a->>'days'; end if;
  if a->>'first_day' <> '2026-09-02' or a->>'last_day' <> '2026-11-30' then
    raise exception 'U2: window % .. %', a->>'first_day', a->>'last_day';
  end if;

  -- U1: four rows, names as written (trimmed, spaces collapsed).
  if jsonb_array_length(a->'items') <> 4 then
    raise exception 'U1: % items, expected 4: %', jsonb_array_length(a->'items'), a->'items';
  end if;

  select x into item from jsonb_array_elements(a->'items') x where x->>'item_name' = 'Edge';
  if item is null or (item->>'sold')::numeric <> 1 or (item->>'days_sold')::int <> 1 then
    raise exception 'U2: the window edge is off by a day: %', item;
  end if;

  select x into item from jsonb_array_elements(a->'items') x where x->>'item_name' = 'Rioja';
  if item is null or (item->>'sold')::numeric <> 60 or (item->>'days_sold')::int <> 30 then
    raise exception 'U1/U2/U3: Rioja %', item;
  end if;

  select x into item from jsonb_array_elements(a->'items') x where x->>'item_name' = 'EFES BİRA 50cl';
  if item is null or (item->>'sold')::numeric <> 63 or (item->>'days_sold')::int <> 21 then
    raise exception 'U1: the spaced EFES BİRA did not join its name: %', item;
  end if;

  select x into item from jsonb_array_elements(a->'items') x where x->>'item_name' = 'efes bira 50cl';
  if item is null or (item->>'sold')::numeric <> 1 then
    raise exception 'U1: lower-case efes bira was folded in SQL (the gateway folds case): %', item;
  end if;

  if exists (select 1 from jsonb_array_elements(a->'items') x where x ? 'item_norm') then
    raise exception 'U1: an item still carries a SQL-folded item_norm';
  end if;

  -- U4: no history.
  if (c->>'days')::int <> 0 or c->'items' <> '[]'::jsonb or c->>'last_day' is not null then
    raise exception 'U4: empty house answered %', c;
  end if;

  -- U5: privileges and security.
  if (select prosecdef from pg_proc where oid = f::regprocedure) then
    raise exception 'U5: history_item_usage became SECURITY DEFINER';
  end if;
  if has_function_privilege('anon', f, 'EXECUTE') or has_function_privilege('authenticated', f, 'EXECUTE') then
    raise exception 'U5: a browser role can execute history_item_usage';
  end if;
  if not has_function_privilege('service_role', f, 'EXECUTE') then
    raise exception 'U5: service_role lost EXECUTE on history_item_usage';
  end if;
end $$;

rollback;
