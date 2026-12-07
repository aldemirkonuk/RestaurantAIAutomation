-- Merge-train B5: drop the ml-based return_glass_pour overload (owed by
-- .planning/tech-debt.d/2026-12-05-train-04-inventory-invoices.md, first entry).
--
-- 20290406100700 added the sale-keyed void, return_glass_pour(uuid, uuid,
-- text, integer, text, timestamptz): it gives back what the named sale
-- BOOKED, at most once across every void of that sale. Main's older 10-argument
-- form from 20271201200000 (ml-based, not capped per sale) was kept beside it
-- on purpose: migrations apply before Railway deploys the gateway, and the
-- gateway live before B4 (96d624325) voided fractions through p_pour_ml.
--
-- B4's gateway (2382ed1b8, live on Railway since 2026-12-05 17:29Z) calls only
-- the sale-keyed form (pos-hub.service.ts and toast.service.ts both pass
-- p_sale_key, never p_pour_ml), so the ml-based form has no caller left and is
-- dropped here. record_glass_pour keeps its own p_pour_ml, rightly.
--
-- PRECONDITION for production: the live gateway must be 2382ed1b8 or later
-- when this applies. If it were still 96d624325, its fraction voids would
-- fail with undefined_function and the POS would not retry them.

DROP FUNCTION IF EXISTS public.return_glass_pour(
  uuid, integer, integer, uuid, uuid, text, uuid, text, text, timestamp with time zone
);

-- Self-check: exactly one return_glass_pour remains, and it is the sale-keyed
-- one with no ml argument.
DO $$
DECLARE
  n_all int;
  n_sale int;
BEGIN
  SELECT count(*),
         count(*) FILTER (WHERE 'p_sale_key' = ANY (p.proargnames)
                            AND NOT ('p_pour_ml' = ANY (p.proargnames)))
    INTO n_all, n_sale
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'return_glass_pour';
  IF n_all <> 1 OR n_sale <> 1 THEN
    RAISE EXCEPTION 'return_glass_pour: expected exactly one sale-keyed definition, found % (% sale-keyed)', n_all, n_sale;
  END IF;
END $$;
