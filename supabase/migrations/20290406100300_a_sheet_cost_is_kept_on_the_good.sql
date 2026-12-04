-- A sheet's cost is kept on the good, and the good's first count books it
-- (ADR 0405, r112 onboarding-r112-3).
--
-- A house that brings its bottle list from a sheet (/house/sheet) may state a
-- cost per bottle. The sheet books no stock (ADR 0016/0020: the first count
-- states stock), so the cost had nowhere to live: restaurant_inventory had no
-- cost column and a lot is only made by a movement.
--
-- 1. restaurant_inventory.stated_cost + stated_cost_currency: what the house's
--    own sheet said one unit costs, in the money the house kept when the sheet
--    came in. Both or neither; the cost is above 0; the money is a 3-letter
--    code. Written only by the bulk door's createOnly path, on a good it creates.
-- 2. record_stock_count: when a count ADDS stock to a good that has never
--    moved (no inventory_transactions row), and its stated cost is in the
--    house's money today, the movement carries that cost as 'manual' (a person
--    stated it), so the lot is costed 'final' (ADR 0103 A1 rules in
--    apply_stock_movement). Every other count books no cost, as before.
--    The body is 20260902190000's, changed only at (5); the movement now names
--    its arguments.
--
-- Not done here: a later count surplus never takes the stated cost (found
-- stock is not bought stock), and a house that changes its money leaves the
-- stated cost unread rather than converting it.

alter table public.restaurant_inventory
  add column if not exists stated_cost numeric(12,2),
  add column if not exists stated_cost_currency text;

alter table public.restaurant_inventory
  add constraint restaurant_inventory_stated_cost_pair
    check ((stated_cost is null) = (stated_cost_currency is null)),
  add constraint restaurant_inventory_stated_cost_positive
    check (stated_cost is null or stated_cost > 0),
  add constraint restaurant_inventory_stated_cost_currency_code
    check (stated_cost_currency is null or stated_cost_currency ~ '^[A-Z]{3}$');

comment on column public.restaurant_inventory.stated_cost is
  'What the house''s own sheet said one unit costs (ADR 0405). Not a lot cost: the good''s first count books it, once, if the money still matches.';
comment on column public.restaurant_inventory.stated_cost_currency is
  'The house''s money (restaurants.currency) when the stated cost was written; the gateway stamps it, the sheet never names it.';

create or replace function public.record_stock_count(
    p_inventory_id     uuid,
    p_counted_qty      integer,
    p_idempotency_key  text,
    p_stock_state      text    default 'live',
    p_source           text    default 'mobile_count',
    p_transaction_type text    default 'reconciliation',
    p_performed_by     uuid    default null,
    p_reason           text    default null
) RETURNS jsonb
    LANGUAGE plpgsql
    AS $$
DECLARE
  v_restaurant uuid;
  v_expected   int;
  v_delta      int;
  v_txn        uuid;
  v_count      public.stock_counts%rowtype;
  v_cost       numeric;
BEGIN
  IF p_stock_state NOT IN ('live','shadow') THEN
    RAISE EXCEPTION 'invalid stock_state %', p_stock_state;
  END IF;
  IF p_counted_qty IS NULL OR p_counted_qty < 0 THEN
    RAISE EXCEPTION 'counted_qty must be a non-negative integer, got %', p_counted_qty;
  END IF;
  -- Refused rather than defaulted. A generated fallback key would make every
  -- retry a second count and quietly turn the agreement rate into a measure of
  -- mobile signal quality.
  IF p_idempotency_key IS NULL OR btrim(p_idempotency_key) = '' THEN
    RAISE EXCEPTION 'p_idempotency_key is required: a count that cannot be de-duplicated cannot be a record';
  END IF;

  -- (1) Lock FIRST. Every count of this item serialises here, which is what
  -- makes the check-then-insert in (2) safe as well as the read in (3) honest.
  SELECT restaurant_id INTO v_restaurant
    FROM public.restaurant_inventory
   WHERE id = p_inventory_id
     FOR UPDATE;
  IF v_restaurant IS NULL THEN
    RAISE EXCEPTION 'inventory % not found', p_inventory_id;
  END IF;

  -- (2) Replay gate. ONE gate for the count and the movement, because they share
  -- a key: a replay returns the original count and never reaches
  -- apply_stock_movement, so the two can never disagree about what a retry is.
  SELECT * INTO v_count FROM public.stock_counts
   WHERE idempotency_key = p_idempotency_key;
  IF FOUND THEN
    RETURN jsonb_build_object(
      'count_id',       v_count.id,
      'expected_qty',   v_count.expected_qty,
      'counted_qty',    v_count.counted_qty,
      'variance_qty',   v_count.variance_qty,
      'transaction_id', v_count.transaction_id,
      'counted_at',     v_count.counted_at,
      'replayed',       true
    );
  END IF;

  -- (3) What the system believed, under the lock.
  SELECT COALESCE(SUM(qty), 0) INTO v_expected
    FROM public.inventory_lots
   WHERE inventory_id = p_inventory_id
     AND stock_state  = p_stock_state;

  v_delta := p_counted_qty - v_expected;

  -- (4) THE COUNT IS RECORDED HERE, UNCONDITIONALLY.
  -- This INSERT is above every branch on v_delta on purpose: it is the one line
  -- that makes an agreeing count representable. ON CONFLICT is belt-and-braces
  -- behind the lock in (1) — the lock already serialises same-item retries.
  INSERT INTO public.stock_counts (
      restaurant_id, inventory_id, stock_state,
      expected_qty, counted_qty, source, reason,
      counted_by, idempotency_key
  ) VALUES (
      v_restaurant, p_inventory_id, p_stock_state,
      v_expected, p_counted_qty, p_source, p_reason,
      p_performed_by, p_idempotency_key
  )
  ON CONFLICT (idempotency_key) DO NOTHING
  RETURNING * INTO v_count;

  IF v_count.id IS NULL THEN
    SELECT * INTO v_count FROM public.stock_counts
     WHERE idempotency_key = p_idempotency_key;
  END IF;

  -- (5) The movement is a CONSEQUENCE of disagreement, not the evidence of the
  -- count. apply_stock_movement re-locks the same restaurant_inventory row in
  -- this same transaction — safe, Postgres row locks are reentrant within one
  -- xact, which is the property set_stock_absolute already relies on.
  --
  -- ADR 0405: the good's FIRST stock may take the cost its house stated on a
  -- sheet. Only when this count adds stock, the good has never moved before
  -- (no ledger row at all, so a drained good is not "first"), and the stated
  -- cost is in the money the house keeps today. Anything else books no cost,
  -- as before. Read under the lock taken in (1).
  IF v_delta > 0 THEN
    SELECT ri.stated_cost INTO v_cost
      FROM public.restaurant_inventory ri
      JOIN public.restaurants r ON r.id = ri.restaurant_id
     WHERE ri.id = p_inventory_id
       AND ri.stated_cost IS NOT NULL
       AND upper(btrim(r.currency)) = ri.stated_cost_currency
       AND NOT EXISTS (
         SELECT 1 FROM public.inventory_transactions t
          WHERE t.inventory_id = p_inventory_id
       );
  END IF;

  IF v_delta <> 0 THEN
    v_txn := public.apply_stock_movement(
      p_inventory_id    => p_inventory_id,
      p_stock_state     => p_stock_state,
      p_delta           => v_delta,
      p_transaction_type => p_transaction_type,
      p_source          => p_source,
      p_performed_by    => p_performed_by,
      p_reason          => p_reason,
      p_unit_cost       => v_cost,
      p_idempotency_key => p_idempotency_key,
      p_cost_provenance => CASE WHEN v_cost IS NULL THEN NULL ELSE 'manual' END
    );
    UPDATE public.stock_counts SET transaction_id = v_txn WHERE id = v_count.id;
  END IF;

  -- (6) last_counted_at stays, and is now stamped inside the same transaction as
  -- the count row rather than in a separate round trip whose failure only warned.
  -- It is no longer EVIDENCE that a count happened — stock_counts is that — it is
  -- a denormalised cache of MAX(counted_at) so the inventory list can render a
  -- freshness badge without a correlated subquery per item.
  UPDATE public.restaurant_inventory
     SET last_counted_at = now()
   WHERE id = p_inventory_id;

  RETURN jsonb_build_object(
    'count_id',       v_count.id,
    'expected_qty',   v_expected,
    'counted_qty',    p_counted_qty,
    'variance_qty',   v_delta,
    'transaction_id', v_txn,
    'counted_at',     v_count.counted_at,
    'replayed',       false
  );
END;
$$;
