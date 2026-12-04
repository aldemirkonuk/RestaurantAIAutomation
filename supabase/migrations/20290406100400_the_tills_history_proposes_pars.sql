-- r112 onboarding g1: the till's past sales propose each good's par.
--
-- 1. history_item_usage(p_restaurant_id) sums pos_sales_history per item name
--    in the SQL, so the gateway never selects raw rows: 90 days x 300 items is
--    27,000 rows, past PostgREST's 1,000-row cap, and a capped read would make
--    every figure silently low. It answers ONE jsonb value, so the item list is
--    not capped either.
--
--    The item is its name, normalised the way history-import.ts `norm` does
--    (trim, collapse spaces, lower case). `item_key` cannot be the key: it is
--    sha256(day | name), one per day, so grouping by it groups nothing.
--
--    The window is the last 90 days the house holds (ending at its newest
--    history day, not today), and D is the number of those days with any
--    history row. A day the till sold nothing has no row, so D counts trading
--    days: a closed Monday is not read as a day of zero sales.
--
-- 2. restaurant_inventory.par_stated_at: when the house itself stated this
--    good's par. The system writes pars of 3 (menu scan) and 6 (bulk create)
--    on its own, and the first orders refuse those values until the house has
--    confirmed its pars (firstCount.ts DEFAULT_PARS). A par the house kept from
--    its till is the house's own even when it happens to be 3 or 6; this stamp
--    says so. NULL means "not known to be stated", never "stated as nothing".
CREATE OR REPLACE FUNCTION public.history_item_usage(p_restaurant_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  WITH latest AS (
    SELECT max(sale_date) AS last_day
    FROM public.pos_sales_history
    WHERE restaurant_id = p_restaurant_id
  ),
  win AS (
    SELECT
      lower(regexp_replace(btrim(h.item_name, E' \t\r\n'), '\s+', ' ', 'g')) AS item_norm,
      h.item_name,
      h.sale_date,
      h.qty
    FROM public.pos_sales_history h, latest
    WHERE h.restaurant_id = p_restaurant_id
      AND latest.last_day IS NOT NULL
      AND h.sale_date > latest.last_day - 90
  ),
  items AS (
    SELECT
      item_norm,
      min(item_name) AS item_name,
      sum(qty) AS sold,
      count(DISTINCT sale_date) AS days_sold
    FROM win
    GROUP BY item_norm
  )
  SELECT jsonb_build_object(
    'days', (SELECT count(DISTINCT sale_date) FROM win),
    'first_day', (SELECT min(sale_date) FROM win),
    'last_day', (SELECT last_day FROM latest),
    'items', COALESCE(
      (SELECT jsonb_agg(jsonb_build_object(
          'item_norm', item_norm,
          'item_name', item_name,
          'sold', sold,
          'days_sold', days_sold
        ) ORDER BY item_norm)
       FROM items),
      '[]'::jsonb
    )
  );
$$;

COMMENT ON FUNCTION public.history_item_usage(uuid) IS
  'r112 onboarding g1: a till''s past sales summed per item name over the last 90 history days, with D = days holding any row. One jsonb value, never raw rows (1,000-row cap).';

REVOKE ALL ON FUNCTION public.history_item_usage(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.history_item_usage(uuid) TO service_role;

ALTER TABLE public.restaurant_inventory
  ADD COLUMN IF NOT EXISTS par_stated_at timestamptz;

COMMENT ON COLUMN public.restaurant_inventory.par_stated_at IS
  'When the house itself stated this good''s par (r112 onboarding g1). A stated par is chosen even at a system default value (3 or 6). NULL: not known to be stated.';
