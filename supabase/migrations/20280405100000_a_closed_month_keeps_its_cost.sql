-- r111 invoices-r111-g1: the owner closes a month, and a closed month's cost of
-- goods never moves again.
--
-- What a close keeps:
--   cost_periods.sales_cost_at_close is the month's sales cost at the moment
--   of the close. Readers take a closed month's figure from there, never from
--   the rows (cost_of_goods_by_month below).
--   period_stock_snapshots is the stock at cost from live lots, taken in the
--   same transaction. value sums priced lots only; unpriced bottles are
--   counted apart in unpriced_qty, and a good with no priced lot has a null
--   value, never 0.
--
-- What a later correction does:
--   Any change to the cost of a sale dated inside a closed month posts its
--   difference (new - old) to cost_adjustments, dated into the first open
--   month. A null old cost posts the full new cost ('costed after close').
--   The row itself still takes the new cost, so the restate maths that read
--   cost_at_sale / cost_unit_at_sale stay right on a second restatement.
--
-- Why a trigger and not three edited functions (the session's call):
--   The writer sweep found four writers of cost_at_sale, not three:
--   restate_sale_cost, cost_unpriced_sales, and the POS void
--   (pos-hub.service.ts voidConsumption sets cost_at_sale = 0); the credit
--   re-cost (#2601) writes through restate_sale_cost. A late POS import can
--   also INSERT a sale dated into a closed month. A row trigger sees every
--   one of them, including writers added later.
--
-- Concurrency: a close takes an exclusive transaction advisory lock per
-- house; every write to a sale's cost takes the shared one. A restate either
-- commits before the close reads the month (and is in sales_cost_at_close)
-- or waits and posts an adjustment. A row lock on cost_periods cannot do
-- this: before a house's first close there is no row to lock.
--
-- Month edges are fixed at close as instants (starts_at, ends_at) in the
-- house's time zone, so a later time-zone change cannot re-date a closed
-- month. A house with no time zone cannot close.
--
-- Supersedes #2714's restaurants.costs_locked_through: that lock leaves a
-- locked sale uncosted for good, so the sum over months never equals the
-- recompute. #2714 and this migration should not both merge.

CREATE TABLE IF NOT EXISTS public.cost_periods (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id uuid NOT NULL REFERENCES public.restaurants(id) ON DELETE CASCADE,
  period_start date NOT NULL,
  period_end date NOT NULL,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  time_zone text NOT NULL,
  sales_cost_at_close numeric(14,6) NOT NULL,
  sales_uncosted_at_close int NOT NULL DEFAULT 0,
  closed_at timestamptz NOT NULL DEFAULT now(),
  closed_by uuid NOT NULL,
  reopened_at timestamptz,
  reopened_by uuid,
  CONSTRAINT cost_periods_month UNIQUE (restaurant_id, period_start),
  CONSTRAINT cost_periods_edges CHECK (period_end >= period_start AND ends_at > starts_at)
);

CREATE TABLE IF NOT EXISTS public.period_stock_snapshots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id uuid NOT NULL REFERENCES public.restaurants(id) ON DELETE CASCADE,
  period_end date NOT NULL,
  inventory_id uuid,
  master_wine_id uuid NOT NULL,
  qty_bottles numeric(14,6) NOT NULL,
  value numeric(14,6),
  unpriced_qty numeric(14,6) NOT NULL DEFAULT 0,
  taken_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT period_stock_snapshots_one UNIQUE NULLS NOT DISTINCT
    (restaurant_id, period_end, inventory_id, master_wine_id)
);

CREATE TABLE IF NOT EXISTS public.cost_adjustments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id uuid NOT NULL REFERENCES public.restaurants(id) ON DELETE CASCADE,
  posted_period_start date NOT NULL,
  source_period_start date NOT NULL,
  source_row_id uuid NOT NULL,
  source_kind text NOT NULL DEFAULT 'sale' CHECK (source_kind IN ('sale')),
  delta numeric(14,6) NOT NULL CHECK (delta <> 0),
  reason text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS cost_adjustments_posted
  ON public.cost_adjustments (restaurant_id, posted_period_start);
CREATE INDEX IF NOT EXISTS cost_adjustments_source
  ON public.cost_adjustments (restaurant_id, source_period_start);

CREATE TABLE IF NOT EXISTS public.cost_period_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id uuid NOT NULL REFERENCES public.restaurants(id) ON DELETE CASCADE,
  period_start date NOT NULL,
  action text NOT NULL CHECK (action IN ('close', 'reopen')),
  performed_by uuid NOT NULL,
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.cost_periods ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.period_stock_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cost_adjustments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cost_period_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.cost_periods, public.period_stock_snapshots,
              public.cost_adjustments, public.cost_period_events
  FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.cost_periods, public.period_stock_snapshots,
             public.cost_adjustments, public.cost_period_events TO service_role;

CREATE OR REPLACE FUNCTION public.cost_close_key(p_restaurant_id uuid)
RETURNS bigint LANGUAGE sql IMMUTABLE
AS $$ SELECT hashtextextended('cost_close:' || p_restaurant_id::text, 0) $$;

-- The closed month a sale's instant falls in, or null.
CREATE OR REPLACE FUNCTION public.cost_closed_month_of(p_restaurant_id uuid, p_at timestamptz)
RETURNS date LANGUAGE sql STABLE
AS $$
  SELECT p.period_start FROM public.cost_periods p
   WHERE p.restaurant_id = p_restaurant_id AND p.reopened_at IS NULL
     AND p_at >= p.starts_at AND p_at < p.ends_at
$$;

CREATE OR REPLACE FUNCTION public.cost_first_open_month(p_restaurant_id uuid)
RETURNS date LANGUAGE sql STABLE
AS $$
  SELECT (max(p.period_end) + 1) FROM public.cost_periods p
   WHERE p.restaurant_id = p_restaurant_id AND p.reopened_at IS NULL
$$;

CREATE OR REPLACE FUNCTION public.cost_after_close_trg()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_old_m date;
  v_new_m date;
  v_old numeric := 0;
  v_new numeric := 0;
  v_reason text;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    PERFORM pg_advisory_xact_lock_shared(public.cost_close_key(OLD.restaurant_id));
    v_old_m := public.cost_closed_month_of(OLD.restaurant_id, OLD.recorded_at);
    IF v_old_m IS NOT NULL THEN v_old := coalesce(OLD.cost_at_sale, 0); END IF;
  END IF;
  IF TG_OP <> 'DELETE' THEN
    PERFORM pg_advisory_xact_lock_shared(public.cost_close_key(NEW.restaurant_id));
    v_new_m := public.cost_closed_month_of(NEW.restaurant_id, NEW.recorded_at);
    IF v_new_m IS NOT NULL THEN v_new := coalesce(NEW.cost_at_sale, 0); END IF;
  END IF;
  IF v_old_m IS NULL AND v_new_m IS NULL THEN
    RETURN NULL;
  END IF;

  v_reason := CASE
    WHEN TG_OP = 'INSERT' THEN 'recorded after close'
    WHEN TG_OP = 'DELETE' THEN 'removed after close'
    WHEN OLD.recorded_at IS DISTINCT FROM NEW.recorded_at
      OR OLD.restaurant_id IS DISTINCT FROM NEW.restaurant_id THEN 'moved across a close'
    WHEN OLD.cost_at_sale IS NULL AND NEW.cost_at_sale IS NOT NULL THEN 'costed after close'
    WHEN NEW.quantity = 0 AND OLD.quantity > 0 THEN 'voided after close'
    ELSE 'restated after close'
  END;

  IF TG_OP = 'UPDATE' AND OLD.restaurant_id = NEW.restaurant_id
     AND v_old_m IS NOT DISTINCT FROM v_new_m THEN
    IF v_new - v_old <> 0 THEN
      INSERT INTO public.cost_adjustments
        (restaurant_id, posted_period_start, source_period_start, source_row_id, delta, reason)
      VALUES (NEW.restaurant_id, public.cost_first_open_month(NEW.restaurant_id),
              v_new_m, NEW.id, v_new - v_old, v_reason);
    END IF;
    RETURN NULL;
  END IF;

  -- The row left a closed month, entered one, or both (different months):
  -- each closed side posts its own part.
  IF v_old_m IS NOT NULL AND v_old <> 0 THEN
    INSERT INTO public.cost_adjustments
      (restaurant_id, posted_period_start, source_period_start, source_row_id, delta, reason)
    VALUES (OLD.restaurant_id, public.cost_first_open_month(OLD.restaurant_id),
            v_old_m, OLD.id, -v_old, v_reason);
  END IF;
  IF v_new_m IS NOT NULL AND v_new <> 0 THEN
    INSERT INTO public.cost_adjustments
      (restaurant_id, posted_period_start, source_period_start, source_row_id, delta, reason)
    VALUES (NEW.restaurant_id, public.cost_first_open_month(NEW.restaurant_id),
            v_new_m, NEW.id, v_new, v_reason);
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS wine_consumption_cost_after_close ON public.wine_consumption_log;
CREATE TRIGGER wine_consumption_cost_after_close
  AFTER INSERT OR DELETE OR UPDATE OF cost_at_sale, recorded_at, restaurant_id
  ON public.wine_consumption_log
  FOR EACH ROW EXECUTE FUNCTION public.cost_after_close_trg();

-- Owner of this house, or 42501 in words.
CREATE OR REPLACE FUNCTION public.cost_period_owner_check(p_restaurant_id uuid, p_user uuid)
RETURNS void LANGUAGE plpgsql STABLE
AS $$
DECLARE v_role text;
BEGIN
  SELECT u.role INTO v_role FROM public.users u
   WHERE u.user_id = p_user AND u.restaurant_id = p_restaurant_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'cost period: this person is not of this house' USING ERRCODE = '42501';
  END IF;
  IF v_role IS DISTINCT FROM 'owner' THEN
    RAISE EXCEPTION 'cost period: only the owner closes or reopens a month' USING ERRCODE = '42501';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.close_cost_period(
  p_restaurant_id uuid, p_month date, p_closed_by uuid
) RETURNS jsonb LANGUAGE plpgsql
AS $$
DECLARE
  v_tz text;
  v_start date;
  v_end date;
  v_last date;
  v_starts timestamptz;
  v_ends timestamptz;
  v_cost numeric(14,6);
  v_uncosted int;
  v_goods int;
BEGIN
  IF p_month IS NULL THEN
    RAISE EXCEPTION 'close_cost_period: which month?' USING ERRCODE = '22023';
  END IF;
  PERFORM public.cost_period_owner_check(p_restaurant_id, p_closed_by);
  SELECT nullif(btrim(timezone), '') INTO v_tz FROM public.restaurants WHERE id = p_restaurant_id;
  IF v_tz IS NULL THEN
    RAISE EXCEPTION 'close_cost_period: this house has no time zone, so its months have no edges; set one first'
      USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(public.cost_close_key(p_restaurant_id));

  v_start := date_trunc('month', p_month)::date;
  v_end := (v_start + interval '1 month' - interval '1 day')::date;
  IF (now() AT TIME ZONE v_tz)::date <= v_end THEN
    RAISE EXCEPTION 'close_cost_period: % is not over in this house yet', to_char(v_start, 'FMMonth YYYY')
      USING ERRCODE = '22023';
  END IF;
  IF public.cost_closed_month_of(p_restaurant_id, (v_start::timestamp AT TIME ZONE v_tz)) IS NOT NULL THEN
    RAISE EXCEPTION 'close_cost_period: % is already closed', to_char(v_start, 'FMMonth YYYY')
      USING ERRCODE = '22023';
  END IF;
  SELECT max(period_end) INTO v_last FROM public.cost_periods
   WHERE restaurant_id = p_restaurant_id AND reopened_at IS NULL;
  IF v_last IS NOT NULL AND v_last <> v_start - 1 THEN
    RAISE EXCEPTION 'close_cost_period: months close in order; the next month to close starts %', v_last + 1
      USING ERRCODE = '22023';
  END IF;

  v_starts := v_start::timestamp AT TIME ZONE v_tz;
  v_ends := (v_end + 1)::timestamp AT TIME ZONE v_tz;
  SELECT coalesce(sum(coalesce(w.cost_at_sale, 0)), 0),
         count(*) FILTER (WHERE w.cost_at_sale IS NULL AND w.quantity > 0)
    INTO v_cost, v_uncosted
    FROM public.wine_consumption_log w
   WHERE w.restaurant_id = p_restaurant_id
     AND w.recorded_at >= v_starts AND w.recorded_at < v_ends;

  INSERT INTO public.cost_periods AS p
    (restaurant_id, period_start, period_end, starts_at, ends_at, time_zone,
     sales_cost_at_close, sales_uncosted_at_close, closed_at, closed_by)
  VALUES (p_restaurant_id, v_start, v_end, v_starts, v_ends, v_tz,
          v_cost, v_uncosted, now(), p_closed_by)
  ON CONFLICT (restaurant_id, period_start) DO UPDATE
     SET period_end = EXCLUDED.period_end, starts_at = EXCLUDED.starts_at,
         ends_at = EXCLUDED.ends_at, time_zone = EXCLUDED.time_zone,
         sales_cost_at_close = EXCLUDED.sales_cost_at_close,
         sales_uncosted_at_close = EXCLUDED.sales_uncosted_at_close,
         closed_at = now(), closed_by = EXCLUDED.closed_by,
         reopened_at = NULL, reopened_by = NULL;

  DELETE FROM public.period_stock_snapshots
   WHERE restaurant_id = p_restaurant_id AND period_end = v_end;
  INSERT INTO public.period_stock_snapshots
    (restaurant_id, period_end, inventory_id, master_wine_id, qty_bottles, value, unpriced_qty)
  SELECT l.restaurant_id, v_end, l.inventory_id, l.master_wine_id,
         sum(l.qty),
         sum(l.qty * l.unit_cost) FILTER (WHERE l.unit_cost IS NOT NULL),
         coalesce(sum(l.qty) FILTER (WHERE l.unit_cost IS NULL), 0)
    FROM public.inventory_lots l
   WHERE l.restaurant_id = p_restaurant_id
     AND l.stock_state = 'live' AND l.status IN ('active', 'reserved') AND l.qty > 0
   GROUP BY l.restaurant_id, l.inventory_id, l.master_wine_id;
  GET DIAGNOSTICS v_goods = ROW_COUNT;

  INSERT INTO public.cost_period_events (restaurant_id, period_start, action, performed_by, detail)
  VALUES (p_restaurant_id, v_start, 'close', p_closed_by,
          jsonb_build_object('sales_cost', v_cost, 'sales_uncosted', v_uncosted, 'goods', v_goods));

  RETURN jsonb_build_object('period_start', v_start, 'period_end', v_end,
                            'sales_cost', v_cost, 'sales_uncosted', v_uncosted,
                            'goods_counted', v_goods);
END;
$$;

CREATE OR REPLACE FUNCTION public.reopen_cost_period(
  p_restaurant_id uuid, p_month date, p_reopened_by uuid
) RETURNS jsonb LANGUAGE plpgsql
AS $$
DECLARE
  v_start date := date_trunc('month', p_month)::date;
  v_last date;
  v_dropped int;
BEGIN
  PERFORM public.cost_period_owner_check(p_restaurant_id, p_reopened_by);
  PERFORM pg_advisory_xact_lock(public.cost_close_key(p_restaurant_id));
  IF NOT EXISTS (SELECT 1 FROM public.cost_periods
                  WHERE restaurant_id = p_restaurant_id AND period_start = v_start
                    AND reopened_at IS NULL) THEN
    RAISE EXCEPTION 'reopen_cost_period: % is not closed', to_char(v_start, 'FMMonth YYYY')
      USING ERRCODE = '22023';
  END IF;
  SELECT max(period_start) INTO v_last FROM public.cost_periods
   WHERE restaurant_id = p_restaurant_id AND reopened_at IS NULL;
  IF v_last > v_start THEN
    RAISE EXCEPTION 'reopen_cost_period: a later month is closed; reopen % first', to_char(v_last, 'FMMonth YYYY')
      USING ERRCODE = '22023';
  END IF;

  -- The month's rows are read live again and already carry every correction,
  -- so the corrections it posted forward would count twice.
  DELETE FROM public.cost_adjustments
   WHERE restaurant_id = p_restaurant_id AND source_period_start = v_start;
  GET DIAGNOSTICS v_dropped = ROW_COUNT;

  UPDATE public.cost_periods SET reopened_at = now(), reopened_by = p_reopened_by
   WHERE restaurant_id = p_restaurant_id AND period_start = v_start;
  INSERT INTO public.cost_period_events (restaurant_id, period_start, action, performed_by, detail)
  VALUES (p_restaurant_id, v_start, 'reopen', p_reopened_by,
          jsonb_build_object('corrections_folded_back', v_dropped));
  RETURN jsonb_build_object('period_start', v_start, 'corrections_folded_back', v_dropped);
END;
$$;

-- The one reader of cost of goods by month. A closed month reads the figure
-- kept at close; an open month reads its rows. Both add the corrections
-- posted into the month.
CREATE OR REPLACE FUNCTION public.cost_of_goods_by_month(
  p_restaurant_id uuid, p_from date, p_to date
) RETURNS TABLE (period_start date, closed boolean, sales_cost numeric,
                 adjustments numeric, corrections int, cost_of_goods numeric,
                 sales_uncosted int)
LANGUAGE plpgsql STABLE
AS $$
DECLARE v_tz text;
BEGIN
  SELECT nullif(btrim(r.timezone), '') INTO v_tz FROM public.restaurants r WHERE r.id = p_restaurant_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'cost_of_goods_by_month: no such house' USING ERRCODE = '42501';
  END IF;
  IF v_tz IS NULL THEN
    RAISE EXCEPTION 'cost_of_goods_by_month: this house has no time zone, so its months have no edges'
      USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
  WITH months AS (
    SELECT g::date AS m
      FROM generate_series(date_trunc('month', p_from), date_trunc('month', p_to), interval '1 month') g
  )
  SELECT mo.m,
         cp.id IS NOT NULL,
         CASE WHEN cp.id IS NOT NULL THEN cp.sales_cost_at_close ELSE live.cost END,
         adj.total,
         adj.n,
         CASE WHEN cp.id IS NOT NULL THEN cp.sales_cost_at_close ELSE live.cost END + adj.total,
         CASE WHEN cp.id IS NOT NULL THEN cp.sales_uncosted_at_close ELSE live.uncosted END
    FROM months mo
    LEFT JOIN public.cost_periods cp
      ON cp.restaurant_id = p_restaurant_id AND cp.period_start = mo.m AND cp.reopened_at IS NULL
    CROSS JOIN LATERAL (
      SELECT coalesce(sum(coalesce(w.cost_at_sale, 0)), 0)::numeric AS cost,
             (count(*) FILTER (WHERE w.cost_at_sale IS NULL AND w.quantity > 0))::int AS uncosted
        FROM public.wine_consumption_log w
       WHERE cp.id IS NULL
         AND w.restaurant_id = p_restaurant_id
         AND w.recorded_at >= (mo.m::timestamp AT TIME ZONE v_tz)
         AND w.recorded_at < ((mo.m + interval '1 month')::timestamp AT TIME ZONE v_tz)
    ) live
    CROSS JOIN LATERAL (
      SELECT coalesce(sum(a.delta), 0)::numeric AS total, count(*)::int AS n
        FROM public.cost_adjustments a
       WHERE a.restaurant_id = p_restaurant_id AND a.posted_period_start = mo.m
    ) adj
   ORDER BY mo.m;
END;
$$;

REVOKE ALL ON FUNCTION public.close_cost_period(uuid, date, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.reopen_cost_period(uuid, date, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.cost_of_goods_by_month(uuid, date, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.cost_after_close_trg() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.cost_period_owner_check(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.close_cost_period(uuid, date, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.reopen_cost_period(uuid, date, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.cost_of_goods_by_month(uuid, date, date) TO service_role;

COMMENT ON TABLE public.cost_adjustments IS
  'r111 g1: a change to the cost of a sale inside a closed month, posted as new - old into the first open month (Xero lock date + 1 day). A null old posts the full new cost (costed after close). Written only by the wine_consumption_cost_after_close trigger; reopen_cost_period folds a month''s own corrections back.';
