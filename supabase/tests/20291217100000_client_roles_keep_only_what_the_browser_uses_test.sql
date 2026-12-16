-- Test for migration client_roles_keep_only_what_the_browser_uses.
-- Run by p4-scratch/sim-run/fixes/db/pgtest.sh (CI does not run supabase/tests).
-- Every failure is collected and raised once, so one run names them all.
-- Runs as a superuser inside a transaction that is rolled back.
begin;

-- Production's shape for spatial_ref_sys: its owner supabase_admin granted
-- anon, authenticated and service_role full DML (a local bootstrap may not).
-- Grant it here so every write probe below gets past the ACL and can only be
-- stopped by the guard trigger -- and the probe checks that it WAS the trigger
-- (its own message), not a missing grant, since both raise SQLSTATE 42501.
grant select, insert, update, delete, truncate on public.spatial_ref_sys to anon, authenticated, service_role;

do $$
declare
  fails text[] := '{}';
  probe int;
  r name;
  op text;
  msg text;
  bad text;
  h_after text;
begin
  select min(srid) into probe from public.spatial_ref_sys;

  -- DB-01: a client role cannot change, delete, add or truncate SRID rows, and
  --        it is the guard that refuses each one ...
  foreach r in array array['anon', 'authenticated', 'service_role']::name[] loop
    if not (has_table_privilege(r, 'public.spatial_ref_sys', 'UPDATE')
            and has_table_privilege(r, 'public.spatial_ref_sys', 'DELETE')
            and has_table_privilege(r, 'public.spatial_ref_sys', 'INSERT')
            and has_table_privilege(r, 'public.spatial_ref_sys', 'TRUNCATE')) then
      fails := fails || format('DB-01 fixture: %s lacks a write grant, so a refusal would prove nothing', r);
    end if;
    foreach op in array array['update', 'delete', 'insert', 'truncate'] loop
      begin
        execute format('set local role %I', r);
        execute case op
          when 'update' then format('update public.spatial_ref_sys set auth_name = %L where srid = %s', 'x', probe)
          when 'delete' then format('delete from public.spatial_ref_sys where srid = %s', probe)
          when 'insert' then 'insert into public.spatial_ref_sys (srid, auth_name, auth_srid, srtext, proj4text) '
                             'values (990001, ''x'', 990001, ''x'', ''x'')'
          else 'truncate public.spatial_ref_sys'
        end;
        fails := fails || format('DB-01: %s could %s spatial_ref_sys', r, op);
        raise exception using errcode = 'P0001', message = 'undo';
      exception
        when insufficient_privilege then
          get stacked diagnostics msg = message_text;
          if msg is distinct from format('public.spatial_ref_sys is read-only for role %s', r) then
            fails := fails || format('DB-01: %s %s was refused, but not by the guard: %s', r, op, msg);
          end if;
        when raise_exception then null;
      end;
    end loop;
  end loop;
  -- ... while the owner side still can (kept behaviour; the extension needs it).
  begin
    update public.spatial_ref_sys set auth_name = auth_name where srid = probe;
  exception when others then
    fails := fails || ('DB-01: the superuser could not update spatial_ref_sys: ' || sqlerrm);
  end;

  -- DB-05: no client privilege on sommelier_conversations.
  foreach r in array array['anon', 'authenticated']::name[] loop
    if has_table_privilege(r, 'public.sommelier_conversations',
         'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') then
      fails := fails || format('DB-05: %s holds a privilege on sommelier_conversations', r);
    end if;
  end loop;

  -- DB-02: the ten named policies are gone; the three vendor reads stay.
  select string_agg(tablename || '.' || policyname, ', ') into bad
  from pg_policies where schemaname = 'public' and policyname in (
    'Users can manage their restaurant event types', 'service_role_full_access_cl',
    'service_role_full_access_rd', 'Service role full access on training_datasets',
    'org_invites_public_read', 'invite_tokens_read_for_redemption',
    'anon_read_master_wine_library', 'conversation_embeddings_restaurant_isolation',
    'provider_conversation_sessions_restaurant_isolation',
    'vendor_promotions_restaurant_isolation');
  if bad is not null then fails := fails || ('DB-02: still present: ' || bad); end if;
  if (select count(*) from pg_policies where schemaname = 'public' and policyname in (
        'vendor_locations_read', 'vendor_portfolio_facets_read', 'vendor_service_territories_read')) <> 3 then
    fails := fails || 'DB-02: a kept vendor directory policy went missing'::text;
  end if;

  -- DB-03: no public non-extension function answers to anon/authenticated ...
  select string_agg(p.oid::regprocedure::text, ', ') into bad
  from pg_proc p
  where p.pronamespace = 'public'::regnamespace
    and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass
                    and d.objid = p.oid and d.deptype = 'e')
    and (has_function_privilege('anon', p.oid, 'EXECUTE')
      or has_function_privilege('authenticated', p.oid, 'EXECUTE'));
  if bad is not null then fails := fails || ('DB-03: client-executable: ' || left(bad, 300)); end if;
  -- ... and the client really is refused (not only the catalog) -- at the
  --     function's door, not by a table its body reads (both are 42501).
  begin
    set local role anon;
    perform public.tenant_isolation_report();
    fails := fails || 'DB-03: anon executed tenant_isolation_report()'::text;
    raise exception using errcode = 'P0001', message = 'undo';
  exception
    when insufficient_privilege then
      get stacked diagnostics msg = message_text;
      if msg is distinct from 'permission denied for function tenant_isolation_report' then
        fails := fails || ('DB-03: anon reached tenant_isolation_report() and was stopped inside it: ' || msg);
      end if;
    when raise_exception then null;
  end;
  -- ... none is left with a mutable search_path ...
  select string_agg(p.oid::regprocedure::text, ', ') into bad
  from pg_proc p
  where p.pronamespace = 'public'::regnamespace
    and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass
                    and d.objid = p.oid and d.deptype = 'e')
    and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%');
  if bad is not null then fails := fails || ('DB-03: mutable search_path: ' || left(bad, 300)); end if;
  -- ... service_role keeps every function, and a pathed function still computes
  --     what it did (wine_signature_hash backs an index and calls another function).
  --     (The migration itself compares service_role's reach before and after;
  --     here, functions that only PUBLIC opened in this model must stay open.)
  select string_agg(x, ', ') into bad
  from unnest(array['public.tenant_isolation_report()',
                    'public.apply_stock_movement(uuid,text,integer,text,text,uuid,text,numeric,uuid,uuid,text,text,text,uuid,text,text,jsonb,uuid,timestamp with time zone)',
                    'public.wine_normalize_text(text)',
                    'public.update_updated_at_column()']) x
  where not has_function_privilege('service_role', x::regprocedure, 'EXECUTE');
  if bad is not null then fails := fails || ('DB-03: service_role lost: ' || bad); end if;
  begin
    set local role service_role;
    h_after := public.wine_signature_hash('Château X', 'Grand Vin', 2015, 'France', 'Bordeaux', 'Merlot');
    raise exception using errcode = 'P0001', message = 'undo';
  exception when raise_exception then null;
  when others then fails := fails || ('DB-03: service_role could not run wine_signature_hash: ' || sqlerrm);
  end;
  if h_after is null or h_after !~ '^[0-9a-f]{64}$' then
    fails := fails || ('DB-03: wine_signature_hash gave service_role ' || coalesce(h_after, 'NULL'));
  end if;
  -- ... and the default for functions postgres creates from now on has the
  --     scope the migration states (its section 4, last block):
  --     public -> no PUBLIC EXECUTE; extensions -> PUBLIC EXECUTE as built in;
  --     a schema created later -> no PUBLIC EXECUTE. The probes are created as
  --     postgres, the role whose default the migration changed.
  set local role postgres;
  create function public.zz_client_roles_probe() returns int language sql as 'select 1';
  if has_function_privilege('anon', 'public.zz_client_roles_probe()', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.zz_client_roles_probe()', 'EXECUTE') then
    fails := fails || 'DB-03: a new function in public is still EXECUTE-able by a client role'::text;
  end if;
  -- Where the platform's per-schema default grants service_role (Supabase does;
  -- a bare local bootstrap may not), the gateway still gets new functions.
  if exists (select 1 from pg_default_acl a, aclexplode(a.defaclacl) x
             where a.defaclrole = 'postgres'::regrole and a.defaclnamespace = 'public'::regnamespace
               and a.defaclobjtype = 'f' and x.grantee = 'service_role'::regrole)
     and not has_function_privilege('service_role', 'public.zz_client_roles_probe()', 'EXECUTE') then
    fails := fails || 'DB-03: a new function in public is not EXECUTE-able by service_role'::text;
  end if;
  if exists (select 1 from pg_namespace where nspname = 'extensions') then
    create function extensions.zz_client_roles_probe() returns int language sql as 'select 1';
    if not has_function_privilege('authenticated', 'extensions.zz_client_roles_probe()', 'EXECUTE')
       or not has_function_privilege('service_role', 'extensions.zz_client_roles_probe()', 'EXECUTE') then
      fails := fails || 'DB-03 scope: a new function in extensions lost the built-in PUBLIC EXECUTE'::text;
    end if;
    -- An extension created by postgres (a superuser postgres: local, CI) keeps
    -- its members callable. hstore is a stand-in that no migration installs.
    if exists (select 1 from pg_available_extensions where name = 'hstore' and installed_version is null) then
      create extension hstore with schema extensions;
      if not has_function_privilege('service_role', 'extensions.akeys(extensions.hstore)', 'EXECUTE') then
        fails := fails || 'DB-03 scope: create extension in extensions gave service_role no EXECUTE'::text;
      end if;
    else
      raise notice 'hstore not available or already installed: extension-member probe not run';
    end if;
  end if;
  create schema zz_client_roles_probe;
  create function zz_client_roles_probe.f() returns int language sql as 'select 1';
  if has_function_privilege('anon', 'zz_client_roles_probe.f()', 'EXECUTE') then
    fails := fails || 'DB-03 scope: a new function in a new schema is EXECUTE-able by PUBLIC'::text;
  end if;
  reset role;

  if cardinality(fails) > 0 then
    raise exception 'FAIL (% of them): %', cardinality(fails), array_to_string(fails, ' | ');
  end if;
  raise notice 'PASS: client roles keep nothing (DB-01, DB-02, DB-03, DB-05)';
end
$$;

rollback;
