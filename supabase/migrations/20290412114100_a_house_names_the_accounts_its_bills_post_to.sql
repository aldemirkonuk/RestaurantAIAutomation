-- r114 invoices-g1: the accounts a house's verified papers post to.
--
-- A verified invoice or credit memo goes to Xero or QuickBooks as a bill, one
-- row per class it bought (the class purchases-by-category gives a line), plus
-- a row each for its charges, its deposits and its header discount. Each row
-- needs the account it posts to, and Xero needs its tax type too, spelled the
-- way the books spell it. This table is that map: one code per (house, class).
--
-- A class with no row here is not given a default account. The bill is held
-- and named instead (MarginEdge holds an unmapped category the same way),
-- because a bill on the wrong account is harder to find than a held one.
--
-- Who: owner and manager of THIS house read and write (the same roles that
-- hold the house's money in the gateway, ROLE_POLICY sees "money"). The
-- gateway checks the role before it touches the table; the policy below is
-- the same rule said again for a direct read.

CREATE TABLE IF NOT EXISTS public.house_account_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id uuid NOT NULL REFERENCES public.restaurants(id) ON DELETE CASCADE,
  class text NOT NULL CHECK (class IN (
    'Wine', 'Beer', 'Spirits', 'Cider/Sake', 'N/A drinks', 'Food', 'Other',
    'Not classed', 'freight', 'deposit', 'discount'
  )),
  account_code text NOT NULL
    CHECK (account_code = btrim(account_code) AND length(account_code) BETWEEN 1 AND 64),
  tax_type text
    CHECK (tax_type IS NULL OR (tax_type = btrim(tax_type) AND length(tax_type) BETWEEN 1 AND 64)),
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT house_account_codes_one UNIQUE (restaurant_id, class)
);

ALTER TABLE public.house_account_codes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.house_account_codes FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.house_account_codes TO authenticated;
GRANT ALL ON public.house_account_codes TO service_role;

DROP POLICY IF EXISTS house_account_codes_books_keepers ON public.house_account_codes;
CREATE POLICY house_account_codes_books_keepers
  ON public.house_account_codes
  FOR ALL TO authenticated
  USING (
    restaurant_id IN (
      SELECT ura.restaurant_id
        FROM public.user_restaurant_access ura
       WHERE ura.user_id = auth.uid()
         AND ura.is_active
         AND ura.role IN ('owner', 'manager')
    )
  )
  WITH CHECK (
    restaurant_id IN (
      SELECT ura.restaurant_id
        FROM public.user_restaurant_access ura
       WHERE ura.user_id = auth.uid()
         AND ura.is_active
         AND ura.role IN ('owner', 'manager')
    )
  );

COMMENT ON TABLE public.house_account_codes IS
  'r114 invoices-g1: per house, the account (and Xero tax type) each bill row class posts to. No row = the bill is held by name, never posted to a default.';
