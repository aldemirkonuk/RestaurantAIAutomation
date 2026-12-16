-- ===========================================================================
-- A sale's kept cost says its tax basis (r114 inventory-3; DD-r114-51,
-- DD-r113-51, DD-r112-55; brief r112-1).
-- ===========================================================================
--
-- WHAT WAS MISSING. A till sale keeps what it cost (wine_consumption_log
-- .cost_at_sale, 20271201100000), and a checked paper restates it
-- (restate_sale_cost v2, 20290406101200). A settled delivery cost says whether
-- tax is inside it (inventory_lots / inventory_lot_revaluations
-- .cost_tax_basis, ADR 0359 C3, 20271226100000). The sale row did not, so a
-- margin read on two sales could not tell a net cost from one with tax.
--
-- WHERE THE BASIS COMES FROM. Not a second decision: the paper's own stamp,
-- as 20271226100000 copies it onto the order's invoice revaluation row
-- (settled_cost_keeps_its_lots_tax_basis). A sale was costed over the orders
-- in cost_parts ([{order_id, lot_id, qty, unit_cost, invoiced}]), or over
-- cost_source_order_id when it has no parts. Its basis is the ONE basis every
-- one of those orders' newest invoice settlement of THIS good in THIS house
-- states, and only when:
--   * cost_at_sale > 0 (a void is zeroed and states nothing);
--   * cost_basis is a paper's word: invoice_lot_wac, pour_lot_wac,
--     invoice_restated, costed_after_sale. A partial, agreed or last-purchase
--     cost was not read from a paper, so it states nothing;
--   * a whole bottle priced from its ledger row (ledger_lot_draw) states the
--     stamp of the one order it names, and only when its unit cost IS the cost
--     that order's paper settled (within 0.0001, ledgerUnitCost's own rounding).
--     restate_sale_cost never touches a draw, so without this no bottle sale
--     could ever say its basis (r115 inventory-1);
--   * a shelf average (invoice_lot_wac, pour_lot_wac) with no parts kept (booked
--     before r109, or over more than 20 lots) states nothing: the order it
--     names is the lot drawn first, not the only one in the average;
--   * every part is invoiced, and every order has a stated stamp, all equal.
-- Anything else is NULL, "not stated". Mixed bases are NULL, never a guess.
--
-- WHEN IT IS WRITTEN. Two triggers, one function:
--   1. BEFORE INSERT/UPDATE of the cost columns (and of cost_tax_basis itself,
--      so no writer can set it by hand) derives it on the sale row.
--   2. AFTER a settlement row is stamped, the sales of that good costed on
--      that order are re-derived. The gateway stamps lots (finaliseAtVerified)
--      before restate_sale_cost, but cost_unpriced_sales runs inside the post
--      that precedes the stamp; this catches that order and any later stamp.
--   The re-derive writes only cost_tax_basis, so the closed-month cost trigger
--   (UPDATE OF cost_at_sale, recorded_at, restaurant_id) never fires for it.
--
-- A DISH SALE (ADR 0412, #2998/#2999) writes no consumption row: its foods
-- are drawn by record_recipe_draw into the ledger and recipe_draws, and its
-- cost is the recipe's cost at read (recipeCost over lot WAC), not a kept
-- settled cost. So a dish sale has no settled-cost row and no tax basis to
-- stamp; nothing here claims one for it.
--
-- Additive and nullable, no backfill (founder 2026-10-12 F2): existing rows
-- read NULL until their cost columns or their order's stamp next move.
--
-- Version: past every migration on main and every remote ref at writing
-- (newest seen: 20290901100000).
-- ===========================================================================

BEGIN;

ALTER TABLE public.wine_consumption_log
  ADD COLUMN IF NOT EXISTS cost_tax_basis text;

ALTER TABLE public.wine_consumption_log
  DROP CONSTRAINT IF EXISTS wine_consumption_log_cost_tax_basis_is_known;
ALTER TABLE public.wine_consumption_log
  ADD CONSTRAINT wine_consumption_log_cost_tax_basis_is_known
  CHECK (cost_tax_basis IS NULL OR cost_tax_basis IN ('net', 'gross_cost'));

COMMENT ON COLUMN public.wine_consumption_log.cost_tax_basis IS
  'Whether cost_at_sale holds tax: net or gross_cost, the one stamp (ADR 0359 C3) every order it was costed over states on its newest invoice settlement of this good. NULL = not stated (no paper, a partial or typed cost, mixed bases, or a void). Derived only by sale_cost_says_its_tax_basis; r114 inventory-3.';

CREATE OR REPLACE FUNCTION public.sale_cost_tax_basis_of(
  p_restaurant_id uuid,
  p_inventory_id uuid,
  p_cost_at_sale numeric,
  p_cost_basis text,
  p_cost_parts jsonb,
  p_source_order_id uuid,
  p_cost_unit_at_sale numeric
) RETURNS text
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  WITH orders AS (
    SELECT CASE WHEN p ->> 'order_id' ~* '^[0-9a-f-]{36}$' THEN (p ->> 'order_id')::uuid END AS order_id,
           coalesce((p ->> 'invoiced')::boolean, false) AS invoiced
      FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_cost_parts) = 'array' THEN p_cost_parts ELSE '[]'::jsonb END) AS t(p)
    UNION ALL
    SELECT p_source_order_id, true
     WHERE p_cost_parts IS NULL
       AND p_cost_basis IN ('invoice_restated', 'costed_after_sale', 'ledger_lot_draw')
  ), stamped AS (
    SELECT o.order_id, o.invoiced,
           (SELECT r.cost_tax_basis
              FROM inventory_lot_revaluations r
             WHERE r.restaurant_id = p_restaurant_id
               AND r.inventory_id = p_inventory_id
               AND r.source_order_id = o.order_id
               AND r.new_cost_provenance = 'invoice'
               AND (p_cost_basis <> 'ledger_lot_draw'
                    OR abs(r.new_unit_cost - p_cost_unit_at_sale) < 0.0001)
             ORDER BY r.created_at DESC, r.id DESC
             LIMIT 1) AS basis
      FROM orders o
  )
  SELECT CASE
           WHEN coalesce(p_cost_at_sale, 0) > 0
            AND p_cost_basis IN ('invoice_lot_wac', 'pour_lot_wac', 'invoice_restated', 'costed_after_sale', 'ledger_lot_draw')
            AND count(*) > 0
            AND bool_and(order_id IS NOT NULL AND invoiced AND basis IS NOT NULL)
            AND count(DISTINCT basis) = 1
           THEN min(basis)
         END
    FROM stamped;
$$;

COMMENT ON FUNCTION public.sale_cost_tax_basis_of(uuid, uuid, numeric, text, jsonb, uuid, numeric) IS
  'r114 inventory-3: the one tax basis every order a sale was costed over states on its newest invoice settlement of the good, or NULL.';

CREATE OR REPLACE FUNCTION public.sale_cost_says_its_tax_basis()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.cost_tax_basis := public.sale_cost_tax_basis_of(
    NEW.restaurant_id, NEW.inventory_id, NEW.cost_at_sale, NEW.cost_basis,
    NEW.cost_parts, NEW.cost_source_order_id, NEW.cost_unit_at_sale);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS sale_cost_says_its_tax_basis ON public.wine_consumption_log;
CREATE TRIGGER sale_cost_says_its_tax_basis
  BEFORE INSERT OR UPDATE OF cost_at_sale, cost_basis, cost_parts, cost_source_order_id,
                             cost_unit_at_sale, inventory_id, restaurant_id, cost_tax_basis
  ON public.wine_consumption_log
  FOR EACH ROW EXECUTE FUNCTION public.sale_cost_says_its_tax_basis();

CREATE OR REPLACE FUNCTION public.settled_stamp_reaches_its_sales()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.source_order_id IS NULL OR NEW.inventory_id IS NULL THEN
    RETURN NULL;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.cost_tax_basis IS NOT DISTINCT FROM OLD.cost_tax_basis THEN
    RETURN NULL;
  END IF;
  -- Writing cost_tax_basis re-runs the BEFORE trigger, which derives it again.
  UPDATE wine_consumption_log w
     SET cost_tax_basis = NULL
   WHERE w.restaurant_id = NEW.restaurant_id
     AND w.inventory_id = NEW.inventory_id
     AND coalesce(w.cost_at_sale, 0) > 0
     AND (w.cost_source_order_id = NEW.source_order_id
          OR w.cost_parts @> jsonb_build_array(jsonb_build_object('order_id', NEW.source_order_id::text)));
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS settled_stamp_reaches_its_sales ON public.inventory_lot_revaluations;
CREATE TRIGGER settled_stamp_reaches_its_sales
  AFTER INSERT OR UPDATE OF cost_tax_basis ON public.inventory_lot_revaluations
  FOR EACH ROW EXECUTE FUNCTION public.settled_stamp_reaches_its_sales();

REVOKE ALL ON FUNCTION public.sale_cost_tax_basis_of(uuid, uuid, numeric, text, jsonb, uuid, numeric) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.sale_cost_says_its_tax_basis() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.settled_stamp_reaches_its_sales() FROM PUBLIC, anon, authenticated;
-- The triggers run as the writer, and the gateway writes sales as service_role.
GRANT EXECUTE ON FUNCTION public.sale_cost_tax_basis_of(uuid, uuid, numeric, text, jsonb, uuid, numeric) TO service_role;

COMMIT;
