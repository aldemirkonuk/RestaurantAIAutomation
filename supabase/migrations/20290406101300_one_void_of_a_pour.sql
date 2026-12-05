-- r109 (DD-r108-21/69): ONE sale-keyed return_glass_pour.
--
-- #1263's sale-keyed function (20290406100700) gives back what the named
-- sale BOOKED, at most once across its voids (QA 8c). The gateway voids each
-- r57 part, whole and fraction, under its own sale key (pos-hub.service.ts).
--
-- #2063's ml-based 10-argument overload (20271201200000) is NOT dropped in
-- this batch: production applies migrations before the new gateway deploys,
-- and main's gateway still calls it for fraction voids, so a drop here would
-- lose voids in that window (merge-train B4 gate). A follow-up migration
-- drops it after the B4 gateway is live; its test restores the "one
-- definition" and "no ml-based call" checks.

DO $$
BEGIN
  IF (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'public' AND p.proname = 'return_glass_pour'
         AND 'p_sale_key' = ANY (p.proargnames)) <> 1 THEN
    RAISE EXCEPTION 'return_glass_pour: expected exactly one sale-keyed definition';
  END IF;
  IF (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'public' AND p.proname = 'return_glass_pour'
         AND NOT ('p_sale_key' = ANY (p.proargnames))
         AND NOT ('p_pour_ml' = ANY (p.proargnames))) <> 0 THEN
    RAISE EXCEPTION 'return_glass_pour: an unknown overload is present';
  END IF;
END $$;
