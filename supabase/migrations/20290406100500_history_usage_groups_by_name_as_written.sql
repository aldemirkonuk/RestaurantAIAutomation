-- r112 onboarding g1 review: history_item_usage groups by the name AS WRITTEN
-- (trimmed, spaces collapsed), not by a lower-cased key built in Postgres.
--
-- The gateway links a till name to a good with normItemName (JavaScript
-- toLowerCase) and filtered "already linked" names the same way, but the RPC
-- keyed its groups with Postgres lower(). The two lower-case the Turkish dotted
-- capital I differently ('EFES BİRA' is 'efes bira' in C.UTF-8 SQL and
-- 'efes bi̇ra' in JS), so a linked Turkish item matched no group: it got no par,
-- was called "linked to no good yet", and "Link them" queued it a second time.
--
-- Case is now folded in ONE place, the gateway (history-pars.ts foldUsageItems),
-- which merges the rows that differ only in case or spacing. The rows stay
-- sums, one per written name, in a single jsonb value (no 1,000-row cap).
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
      regexp_replace(btrim(h.item_name, E' \t\r\n'), '\s+', ' ', 'g') AS item_name,
      h.sale_date,
      h.qty
    FROM public.pos_sales_history h, latest
    WHERE h.restaurant_id = p_restaurant_id
      AND latest.last_day IS NOT NULL
      AND h.sale_date > latest.last_day - 90
  ),
  items AS (
    SELECT
      item_name,
      sum(qty) AS sold,
      count(DISTINCT sale_date) AS days_sold
    FROM win
    GROUP BY item_name
  )
  SELECT jsonb_build_object(
    'days', (SELECT count(DISTINCT sale_date) FROM win),
    'first_day', (SELECT min(sale_date) FROM win),
    'last_day', (SELECT last_day FROM latest),
    'items', COALESCE(
      (SELECT jsonb_agg(jsonb_build_object(
          'item_name', item_name,
          'sold', sold,
          'days_sold', days_sold
        ) ORDER BY item_name)
       FROM items),
      '[]'::jsonb
    )
  );
$$;

COMMENT ON FUNCTION public.history_item_usage(uuid) IS
  'r112 onboarding g1: a till''s past sales summed per item name AS WRITTEN (trimmed, spaces collapsed; the gateway folds case) over the last 90 history days, with D = days holding any row. One jsonb value, never raw rows (1,000-row cap).';

REVOKE ALL ON FUNCTION public.history_item_usage(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.history_item_usage(uuid) TO service_role;
