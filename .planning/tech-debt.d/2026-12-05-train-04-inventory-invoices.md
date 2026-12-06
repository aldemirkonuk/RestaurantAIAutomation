## Two `return_glass_pour` definitions live side by side until B4's gateway is deployed — RESOLVED 2026-12-06 (B5) — 2026-12-05

**Resolved** on merge-train B5 (`train/05-mail`), in the commit that adds
`supabase/migrations/20290406105500_a_void_gives_back_by_its_sale_only.sql`
(`git log --format=%h -1 -- <that file>`). Step 3 first: on `origin/main` 2382ed1b8
and on B5, the only `return_glass_pour` calls are `pos-hub.service.ts` and
`toast.service.ts`, both passing `p_sale_key` and no `p_pour_ml` (the B3 gateway,
96d624325, still passed `p_pour_ml`). Step 1: the migration drops the 10-argument
form and asserts exactly one sale-keyed definition remains. Step 2: O1 and O5 of
`20290406101300_one_void_of_a_pour_test.sql` are 2c1f94053's text again (one
comment line added). Proof: `pgtest.sh lane` on a template from 2382ed1b8, in
the B5 evidence dir (`merge-train/B5/verify.md`). Precondition carried in the
migration's header: the live gateway must be 2382ed1b8 or later when B5's
migrations apply (Railway reported it live 2026-12-05 17:29Z).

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

## `record_glass_pour` is executable by anon and authenticated — RESOLVED 2026-12-06 (B5) — 2026-12-05

**Resolved** on merge-train B5, in the commit that adds
`supabase/migrations/20290406105600_only_the_gateway_records_a_pour.sql`. Callers
checked first: the gateway calls it through `DatabaseService` (built with
`SUPABASE_SERVICE_ROLE_KEY`) in `inventory.service.ts`, `pos-hub.service.ts` and
`toast.service.ts`; the one SQL caller, `record_recipe_draw`, is INVOKER and
service_role-only; `apps/web` and `apps/mobile` make no Supabase `rpc` call. The
migration revokes EXECUTE from PUBLIC, anon and authenticated, grants it to
service_role and self-checks with `has_function_privilege`;
`supabase/tests/20290406105600_only_the_gateway_records_a_pour_test.sql` pins it
(privilege reads only, no denied call).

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
