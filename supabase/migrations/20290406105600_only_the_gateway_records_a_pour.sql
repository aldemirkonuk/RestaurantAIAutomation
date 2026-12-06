-- Merge-train B5: record_glass_pour is executable by the gateway's
-- service_role only (owed by
-- .planning/tech-debt.d/2026-12-05-train-04-inventory-invoices.md, second entry).
--
-- No migration ever revoked the default PUBLIC EXECUTE on record_glass_pour,
-- so on a database built from main anon and authenticated could call it
-- (has_function_privilege true for both, measured on 96d624325).
-- return_glass_pour and record_recipe_draw are already service_role-only.
--
-- Callers checked before this landed: the gateway (inventory.service.ts
-- recordPour, pos-hub.service.ts, toast.service.ts) calls it through
-- DatabaseService, a client built with SUPABASE_SERVICE_ROLE_KEY; the one SQL
-- caller, record_recipe_draw, is SECURITY INVOKER and executable by
-- service_role only. apps/web and apps/mobile make no Supabase rpc call at all.
--
-- The function stays SECURITY INVOKER (asserted by 20261222100000's
-- self-check); only who may EXECUTE it changes.

REVOKE ALL ON FUNCTION public.record_glass_pour(
  uuid, integer, integer, uuid, text, uuid, text, text, timestamp with time zone
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.record_glass_pour(
  uuid, integer, integer, uuid, text, uuid, text, text, timestamp with time zone
) TO service_role;

DO $$
DECLARE
  f constant text := 'public.record_glass_pour(uuid, integer, integer, uuid, text, uuid, text, text, timestamp with time zone)';
BEGIN
  IF has_function_privilege('anon', f, 'EXECUTE')
     OR has_function_privilege('authenticated', f, 'EXECUTE')
     OR NOT has_function_privilege('service_role', f, 'EXECUTE') THEN
    RAISE EXCEPTION 'record_glass_pour: EXECUTE must be service_role only';
  END IF;
END $$;
