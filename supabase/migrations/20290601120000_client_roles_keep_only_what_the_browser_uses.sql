-- Client roles keep only what the browser uses: nothing.
--
-- The publishable (anon) key ships in the web bundle, so `anon` and
-- `authenticated` are the roles a stranger holds. Four gaps were still open for
-- them on production (read-only catalog queries, 2026-12-03/04). This file closes
-- each one with a statement that works when it runs as `postgres` -- which is
-- not a superuser and not a member of `supabase_admin` in production -- and it
-- ends by measuring the outcome. It is idempotent: every statement is either
-- `create or replace`, `if [not] exists`, guarded by a catalog check, or a
-- REVOKE/ALTER that is a no-op the second time.
--
-- WHAT THE BROWSER USES (measured on the tree this file ships in)
--   * No `.rpc(` and no `/rest/v1/rpc` anywhere in apps/web/src, apps/mobile or
--     packages, so no client calls a Postgres function.
--   * The anon-key client (apps/web/src/lib/supabase.ts) has one importer,
--     useSommelierQueries.ts, whose three hooks have ZERO callers. The web app
--     never signs in to Supabase Auth, so even a caller would see `auth.uid()`
--     NULL and the table's only policy (`user_id = auth.uid()`) returns no row
--     and accepts no write. The privileges it needs are therefore none.
--   * No RLS policy in production calls a public function (only auth.uid(),
--     auth.jwt(), now() and subselects), and the 12 triggers in auth, storage and
--     realtime call only their own schemas' functions. pg_cron is not installed.
--
-- WHAT POSTGRES CANNOT DO, so this file does not pretend to
--   `spatial_ref_sys` is owned by supabase_admin, and postgres holds its
--   privileges without grant option. As postgres: REVOKE ... FROM anon is a
--   silent no-op (a WARNING, nothing revoked), ENABLE ROW LEVEL SECURITY fails
--   with "must be owner", and ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin
--   fails with "permission denied". PostGIS 3.3.7 is not relocatable. What
--   postgres DOES hold on the table is TRIGGER, so section 1 uses it. The REVOKE
--   and the supabase_admin default-ACL change still need Supabase support.

-- ---------------------------------------------------------------------------
-- 1. DB-01 -- spatial_ref_sys: refuse every write that is not the extension's.
--
-- anon and authenticated hold INSERT/UPDATE/DELETE/TRUNCATE on it with RLS off,
-- so `PATCH /rest/v1/spatial_ref_sys?srid=eq.4326` with the public key rewrites
-- the SRID that geography distance (search_distributors) reads. A BEFORE trigger
-- raises for every role except the two that maintain PostGIS (supabase_admin,
-- and postgres for a deliberate migration) and superusers. Deny by default: no
-- server code writes SRIDs either, so service_role is refused too.
--
-- Note for whoever reverses this: DROP TRIGGER needs table ownership, which
-- postgres does not have. To switch the guard off without support, replace the
-- function body below with one that returns NEW/OLD.
-- ---------------------------------------------------------------------------
create or replace function public.spatial_ref_sys_refuses_client_writes()
returns trigger
language plpgsql
security invoker
set search_path = pg_catalog, pg_temp
as $fn$
begin
  if current_user in ('postgres', 'supabase_admin')
     or exists (select 1 from pg_catalog.pg_roles r
                where r.rolname = current_user and r.rolsuper) then
    if tg_level = 'STATEMENT' then
      return null;
    elsif tg_op = 'DELETE' then
      return old;
    end if;
    return new;
  end if;
  raise exception 'public.spatial_ref_sys is read-only for role %', current_user
    using errcode = '42501',
          hint = 'SRID definitions belong to PostGIS; see migration client_roles_keep_only_what_the_browser_uses.';
end
$fn$;

-- A trigger fires without an EXECUTE check on the caller, so nobody needs it.
revoke all on function public.spatial_ref_sys_refuses_client_writes() from public, anon, authenticated;

-- Where this role cannot add a trigger (a database whose supabase_admin default
-- ACL never granted postgres anything), clients were never granted writes either;
-- the guard is then unnecessary and skipped. Clients able to write while the
-- guard cannot be added aborts the migration instead.
do $$
declare
  clients_can_write boolean := exists (
    select 1 from unnest(array['anon', 'authenticated']::name[]) r
    where has_table_privilege(r, 'public.spatial_ref_sys', 'INSERT,UPDATE,DELETE,TRUNCATE'));
begin
  if not has_table_privilege(current_user, 'public.spatial_ref_sys', 'TRIGGER') then
    if clients_can_write then
      raise exception 'DB-01: anon/authenticated can write public.spatial_ref_sys and % cannot add the guard trigger', current_user;
    end if;
    raise notice 'DB-01: clients cannot write public.spatial_ref_sys here; guard trigger not needed';
    return;
  end if;
  if not exists (select 1 from pg_trigger
                 where tgrelid = 'public.spatial_ref_sys'::regclass
                   and tgname = 'spatial_ref_sys_refuses_client_row_writes') then
    create trigger spatial_ref_sys_refuses_client_row_writes
      before insert or update or delete on public.spatial_ref_sys
      for each row execute function public.spatial_ref_sys_refuses_client_writes();
  end if;
  if not exists (select 1 from pg_trigger
                 where tgrelid = 'public.spatial_ref_sys'::regclass
                   and tgname = 'spatial_ref_sys_refuses_client_truncate') then
    create trigger spatial_ref_sys_refuses_client_truncate
      before truncate on public.spatial_ref_sys
      for each statement execute function public.spatial_ref_sys_refuses_client_writes();
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- 2. DB-05 -- sommelier_conversations: the OD-72 exception has no consumer left.
--
-- OD-72 excluded this table from its sweep because SommelierAI.tsx read it with
-- the anon key. That component is gone and the hooks have no callers (header).
-- postgres made these grants (`anon=arwdDxtm/postgres`), so here a REVOKE works.
-- ---------------------------------------------------------------------------
revoke all on public.sommelier_conversations from anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. DB-02 -- latent permissive or broken policies on client roles.
--
-- Inert today only because the tables carry no client grant; one stray GRANT
-- would make each a hole. Dropped rather than rewritten: service_role and
-- postgres carry BYPASSRLS, so every server read and write is unaffected, and a
-- table with RLS on and no client policy is this repo's deny-by-design shape
-- (151 tables already). Writing "correct" client policies would invent a
-- client access model for a product whose clients never touch these tables.
--   * `true` for role public on tenant or token tables: calendar_event_types
--     (ALL), crawl_log / restaurant_directory / training_datasets (named
--     "service role" but written for public; service_role bypasses RLS anyway),
--     organization_invites (SELECT, every invite), invite_tokens (SELECT, every
--     unused token -- redemption runs server-side, ADR 0021).
--   * master_wine_library anon read `true`: the table carries
--     provisional_for_restaurant_id, so it is not a purely global directory.
--   * `<table>.id = auth.uid()` inside the users subselect: compares the row's
--     own id to the caller, never what was meant (conversation_embeddings,
--     provider_conversation_sessions, vendor_promotions).
-- Kept, on purpose: vendor_locations_read, vendor_portfolio_facets_read,
-- vendor_service_territories_read (SELECT true TO authenticated on vendor
-- directory tables with no tenant column -- whether the vendor directory is
-- public is a product call, and they stay inert without a grant), and
-- menu_items / restaurant_menus (users.user_id is a real column; no evidence
-- the predicate is wrong).
-- ---------------------------------------------------------------------------
drop policy if exists "Users can manage their restaurant event types" on public.calendar_event_types;
drop policy if exists service_role_full_access_cl on public.crawl_log;
drop policy if exists service_role_full_access_rd on public.restaurant_directory;
drop policy if exists "Service role full access on training_datasets" on public.training_datasets;
drop policy if exists org_invites_public_read on public.organization_invites;
drop policy if exists invite_tokens_read_for_redemption on public.invite_tokens;
drop policy if exists anon_read_master_wine_library on public.master_wine_library;
drop policy if exists conversation_embeddings_restaurant_isolation on public.conversation_embeddings;
drop policy if exists provider_conversation_sessions_restaurant_isolation on public.provider_conversation_sessions;
drop policy if exists vendor_promotions_restaurant_isolation on public.vendor_promotions;

-- ---------------------------------------------------------------------------
-- 4. DB-03 -- functions: no EXECUTE for PUBLIC, anon or authenticated, and a
--    fixed search_path on every function that lacks one.
--
-- No list of functions is written here: the loop reads pg_proc when it runs, so
-- it covers every function the corpus has created by then, and the default
-- privilege below covers the ones created after it. For scale only (counts
-- go stale; the loop does not depend on them): production on 2026-12-04 had
-- 181 non-extension functions in public, all owned by postgres, 113 executable
-- by authenticated (112 by anon), all SECURITY INVOKER, every one of the 113
-- with an explicit service_role grant. A PGlite build of origin/main b13c9091d
-- (2026-12-11, every migration) had 264 such functions; this block closed 127 and
-- pinned the search_path of 112. Revoking PUBLIC takes nothing from the
-- gateway; the loop still grants service_role first wherever it can execute
-- today, so a database that differs keeps it too.
--
-- Extension members are skipped: supabase_admin owns all 973 in production and
-- postgres cannot revoke on them (PostGIS, vector, pg_trgm, ltree are pure
-- functions apart from st_estimatedextent, which PostgREST cannot call: no
-- named arguments, PGRST202 live).
--
-- search_path: `public, extensions, pg_temp` -- the postgres role's own path
-- with pg_temp pinned last. Not '' (every body that names a table unqualified
-- would fail at run time), not `public, pg_temp` (a body calling pgcrypto or
-- uuid-ossp unqualified would lose them; none does today, measured).
-- ---------------------------------------------------------------------------
do $$
declare
  f record;
  n_revoked int := 0;
  n_pathed int := 0;
  srv_before oid[];
  lost text;
begin
  -- What service_role can run now, measured before anything changes.
  select coalesce(array_agg(p.oid), '{}') into srv_before
  from pg_proc p
  where p.pronamespace = 'public'::regnamespace
    and has_function_privilege('service_role', p.oid, 'EXECUTE');

  for f in
    select p.oid,
           p.oid::regprocedure as sig,
           has_function_privilege('service_role', p.oid, 'EXECUTE') as srv_can,
           not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c
                       where c like 'search_path=%') as path_mutable
    from pg_proc p
    where p.pronamespace = 'public'::regnamespace
      and p.proowner = current_user::regrole
      and not exists (select 1 from pg_depend d
                      where d.classid = 'pg_proc'::regclass
                        and d.objid = p.oid and d.deptype = 'e')
  loop
    if f.srv_can then
      execute format('grant execute on function %s to service_role', f.sig);
    end if;
    if has_function_privilege('anon', f.oid, 'EXECUTE')
       or has_function_privilege('authenticated', f.oid, 'EXECUTE') then
      execute format('revoke execute on function %s from public, anon, authenticated', f.sig);
      n_revoked := n_revoked + 1;
    end if;
    if f.path_mutable then
      execute format('alter function %s set search_path = public, extensions, pg_temp', f.sig);
      n_pathed := n_pathed + 1;
    end if;
  end loop;
  select string_agg(o::regprocedure::text, ', ') into lost
  from unnest(srv_before) o
  where not has_function_privilege('service_role', o, 'EXECUTE');
  if lost is not null then
    raise exception 'DB-03 would break the gateway: service_role lost EXECUTE on %', lost;
  end if;
  raise notice 'client roles: EXECUTE revoked on % function(s); search_path fixed on % function(s)',
    n_revoked, n_pathed;
end
$$;

-- Functions postgres creates from now on. What PostgreSQL does (docs, ALTER
-- DEFAULT PRIVILEGES; measured in PGlite, ADR 0159 option 2b):
--   * A function gets its owner's GLOBAL default ACL (pg_default_acl row with
--     defaclnamespace = 0), or the built-in one (owner + PUBLIC EXECUTE) when
--     there is no such row; then the per-schema row for its schema, if any, is
--     ADDED on top. A per-schema row can only add -- `... in schema public
--     revoke execute on functions from public` is a no-op (ADR 0159, measured).
--   * So the only statement that takes PUBLIC EXECUTE away is the global one,
--     and by itself it reaches every schema postgres ever creates a function in.
--
-- Scope chosen: closed in `public` (the schema PostgREST serves) and in any
-- schema created later; the built-in default kept in `extensions`. Concretely,
-- for a function postgres creates after this file:
--   * in public: EXECUTE for postgres plus the per-schema grants -- on Supabase
--     that is service_role (production's postgres/public row is
--     {postgres=X,service_role=X}; OD-72 removed anon/authenticated from it),
--     so the gateway keeps new functions and clients get none;
--   * in extensions: PUBLIC EXECUTE, exactly as before, through the per-schema
--     GRANT below. That covers `create extension ... with schema extensions`
--     where the role running it is a superuser postgres (a local or CI
--     database), so those builds do not diverge from production. In production
--     supautils creates extension members as supabase_admin, whose defaults this
--     file does not and cannot touch (973 members, all supabase_admin-owned);
--   * in any other schema, existing or new: owner-only plus that schema's own
--     per-schema grants. The corpus creates functions only in public (every
--     `create [or replace] function` in supabase/migrations, measured on
--     origin/main 2026-12-11), so this changes nothing today; a migration that
--     adds a function elsewhere must GRANT what its caller needs.
--   * Not covered: functions created by any other role, and CREATE OR REPLACE
--     of a function that already exists (its ACL is kept -- every existing
--     public function was closed by the loop above).
alter default privileges for role postgres revoke execute on functions from public;
do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'extensions') then
    execute 'alter default privileges for role postgres in schema extensions grant execute on functions to public';
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- 5. Assert the outcome -- by behaviour where the behaviour can be tried.
-- ---------------------------------------------------------------------------
do $$
declare
  role_before name := current_user;
  probe_srid int;
  r name;
  bad text;
begin
  -- 5a. DB-01: anon and authenticated cannot change a SRID row. The probe is a
  --     no-op UPDATE (a column set to itself) and the whole migration aborts if
  --     it is not refused, so no row can change. Delete, insert and truncate are
  --     probed by the test file, never against a live table from here.
  select min(srid) into probe_srid from public.spatial_ref_sys;
  if probe_srid is null then
    raise exception 'cannot assert DB-01: public.spatial_ref_sys is empty';
  end if;
  foreach r in array array['anon', 'authenticated']::name[] loop
    begin
      execute format('set local role %I', r);
      update public.spatial_ref_sys set auth_name = auth_name where srid = probe_srid;
      raise exception 'DB-01 not closed: % can UPDATE public.spatial_ref_sys', r
        using errcode = 'P0001';
    exception when insufficient_privilege then
      null;  -- refused: by the trigger, or (where the grant is absent) by the ACL
    end;
  end loop;
  if current_user <> role_before then
    raise exception 'assertion left the session as % (expected %)', current_user, role_before;
  end if;
  if (select count(*) from pg_trigger
      where tgrelid = 'public.spatial_ref_sys'::regclass
        and tgname in ('spatial_ref_sys_refuses_client_row_writes',
                       'spatial_ref_sys_refuses_client_truncate')
        and tgenabled <> 'D') <> 2
     and exists (select 1 from unnest(array['anon', 'authenticated']::name[]) c
                 where has_table_privilege(c, 'public.spatial_ref_sys', 'INSERT,UPDATE,DELETE,TRUNCATE')) then
    raise exception 'DB-01 not closed: clients hold write grants and the guard triggers are missing or disabled';
  end if;

  -- 5b. DB-05: no client privilege of any kind on sommelier_conversations.
  foreach r in array array['anon', 'authenticated']::name[] loop
    if has_table_privilege(r, 'public.sommelier_conversations',
         'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') then
      raise exception 'DB-05 not closed: % still holds a privilege on sommelier_conversations', r;
    end if;
  end loop;

  -- 5c. DB-02: no `true` policy for a client role outside the three kept vendor
  --     directory reads, and no `<table>.id = auth.uid()` predicate.
  select string_agg(tablename || '.' || policyname, ', ' order by tablename, policyname) into bad
  from pg_policies
  where schemaname = 'public'
    and roles && array['public', 'anon', 'authenticated']::name[]
    and (qual = 'true' or with_check = 'true')
    and (tablename, policyname) not in (
      ('vendor_locations', 'vendor_locations_read'),
      ('vendor_portfolio_facets', 'vendor_portfolio_facets_read'),
      ('vendor_service_territories', 'vendor_service_territories_read'));
  if bad is not null then
    raise exception 'DB-02 not closed: client-role policies that admit every row: %', bad;
  end if;
  select string_agg(tablename || '.' || policyname, ', ') into bad
  from pg_policies
  where schemaname = 'public'
    and coalesce(qual, '') ~ ('\m' || tablename || '\.id = auth\.uid\(\)');
  if bad is not null then
    raise exception 'DB-02 not closed: policies comparing the row id to auth.uid(): %', bad;
  end if;

  -- 5d. DB-03: no non-extension public function answers to a client role, and
  --     none postgres owns is left with a mutable search_path.
  select string_agg(p.oid::regprocedure::text, ', ') into bad
  from pg_proc p
  where p.pronamespace = 'public'::regnamespace
    and not exists (select 1 from pg_depend d
                    where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')
    and (has_function_privilege('anon', p.oid, 'EXECUTE')
      or has_function_privilege('authenticated', p.oid, 'EXECUTE'));
  if bad is not null then
    raise exception 'DB-03 not closed: client-executable functions: %', bad;
  end if;
  select string_agg(p.oid::regprocedure::text, ', ') into bad
  from pg_proc p
  where p.pronamespace = 'public'::regnamespace
    and p.proowner = current_user::regrole
    and not exists (select 1 from pg_depend d
                    where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')
    and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%');
  if bad is not null then
    raise exception 'DB-03 not closed: functions with a mutable search_path: %', bad;
  end if;
  if exists (select 1 from pg_default_acl a
             where a.defaclrole = 'postgres'::regrole and a.defaclnamespace = 0
               and a.defaclobjtype = 'f'
               and exists (select 1 from aclexplode(a.defaclacl) x where x.grantee = 0))
     or not exists (select 1 from pg_default_acl a
                    where a.defaclrole = 'postgres'::regrole and a.defaclnamespace = 0
                      and a.defaclobjtype = 'f') then
    raise exception 'DB-03 not closed: postgres''s global default still grants EXECUTE to PUBLIC';
  end if;
  if exists (select 1 from pg_namespace where nspname = 'extensions')
     and not exists (select 1 from pg_default_acl a
                     where a.defaclrole = 'postgres'::regrole
                       and a.defaclnamespace = 'extensions'::regnamespace
                       and a.defaclobjtype = 'f'
                       and exists (select 1 from aclexplode(a.defaclacl) x
                                   where x.grantee = 0 and x.privilege_type = 'EXECUTE')) then
    raise exception 'DB-03 scope: schema extensions lost the built-in PUBLIC EXECUTE default';
  end if;

  raise notice 'client roles: spatial_ref_sys refuses client writes; sommelier_conversations, '
               'public functions and the dropped policies give anon/authenticated nothing.';
end
$$;
