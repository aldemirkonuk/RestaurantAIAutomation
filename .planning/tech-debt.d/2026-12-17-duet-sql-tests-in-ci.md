## One SQL test needs plain Postgres, and CI has no plain-Postgres lane — OPEN — 2026-12-17

Filed by `duet/sql-tests-in-ci` (#3341), which made `schema-parity.yml` run every `supabase/tests/*.sql` file on the job's fresh Supabase database, as `supabase_admin`.

**What is true.** `20291218500400_the_kept_menus_count_as_the_roles_that_call_test.sql` makes its calls as `anon`, `authenticated` and `service_role`. Its header says it is for plain Postgres only, because supabase/postgres 17.6.1.106 crashes the whole server on an EXECUTE denial. It stops itself on a Supabase image (it looks for `supautils`), so the step names it in `plain_only`, prints a warning, and does not run it. Its sibling, which reads the same privileges as a superuser, does run. Its header points to a `pgtest.sh` template that is not in the repo.

**What closes it.** A CI job on plain Postgres that applies `supabase/migrations` and runs this file, or a Supabase image that no longer crashes on a denied EXECUTE. When either lands, take the file out of `plain_only` and strike this entry.
