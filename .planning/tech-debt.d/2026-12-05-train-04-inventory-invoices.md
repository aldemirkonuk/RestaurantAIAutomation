## Two `return_glass_pour` definitions live side by side until B4's gateway is deployed — OPEN — 2026-12-05

Merge-train batch B4 (PR #2984) adds the sale-keyed void
`return_glass_pour(uuid, uuid, text, integer, text, timestamptz)` in
`supabase/migrations/20290406100700_a_void_gives_back_the_pour.sql`. It keeps main's
10-argument ml-based `return_glass_pour(uuid, integer, integer, uuid, uuid, text,
uuid, text, text, timestamptz)` (from `20271201200000`) **on purpose**.

**Why both are kept.** Migrations apply on merge, before Railway deploys the new
gateway. Main's gateway calls the ml-based form for fraction and volume voids.
If that form were dropped in the same batch, every such void in the window would
fail. The old gateway answers the POS with HTTP 200 and `errors[]`, so nothing
would retry it. Commit 20f223a8f keeps it.

Both forms are callable by `service_role` only. Named-argument calls cannot hit
the wrong form: only the new one has `p_sale_key`, only the old one has
`p_pour_ml`.

**Owed (the fix that closes this entry).** These steps run in the first batch
merged after B4's gateway is live (B5). Check that
`https://mudavym.com/api/v1/health/live` reports the B4 merge commit first.
1. Add a migration, numbered after every version on main, that drops the
   10-argument form and asserts exactly one `return_glass_pour` remains.
2. Restore the strict O1 ("exactly one definition") and O5 ("the ml-based call
   raises undefined_function") checks in
   `supabase/tests/20290406101300_one_void_of_a_pour_test.sql`. Their
   pre-20f223a8f text is at `git show 2c1f94053:supabase/tests/20290406101300_one_void_of_a_pour_test.sql`.
3. Confirm the live gateway makes no `return_glass_pour` call that passes
   `p_pour_ml` (`apps/api-gateway/src/pos-hub/pos-hub.service.ts`). A plain grep
   for `p_pour_ml` is not enough: `record_glass_pour` still takes it, rightly
   (`pos-hub.service.ts`, `toast.service.ts`).

**Severity:** low while open. A dead overload stays callable by `service_role`
only. If this is never closed, the ml-based path stays a second way to void
that is not capped at once per sale.

## `record_glass_pour` is executable by anon and authenticated — OPEN — 2026-12-05

Found while verifying B4's grants. This is already true on main and B4 does not
change it. On a database built from `origin/main` 96d624325,
`record_glass_pour(uuid, integer, integer, uuid, text, uuid, text, text,
timestamptz)` returns `true` from `has_function_privilege` for `anon` and for
`authenticated`.

It is `SECURITY INVOKER`, so the caller's row-level security on the tables it
writes still applies. No migration ever revoked the default PUBLIC EXECUTE on it.
`return_glass_pour`, by contrast, is locked down to `service_role`.

**Fix.** Add a migration with
`REVOKE ALL ... FROM PUBLIC, anon, authenticated; GRANT EXECUTE ... TO service_role;`
for that signature. First check that no web or mobile client calls it directly;
only the gateway should.

**Severity:** low. With RLS in force, an authenticated caller can do no more than
its own table grants allow. It is still a stock-moving function that no client
should call.
