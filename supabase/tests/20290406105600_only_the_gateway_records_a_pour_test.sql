-- B5: record_glass_pour is executable by service_role only, never by a
-- browser role. Privilege reads only (no denied call is attempted: the local
-- supabase/postgres 17.6.1.106 image crashes on an EXECUTE denial).
-- Self-asserting; changes nothing.

do $$
declare
  f constant text := 'public.record_glass_pour(uuid, integer, integer, uuid, text, uuid, text, text, timestamp with time zone)';
begin
  -- G1: one definition, the signature this test names.
  if (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname = 'record_glass_pour') <> 1 then
    raise exception 'G1: expected exactly one public.record_glass_pour';
  end if;
  -- G2: no browser role may execute it, PUBLIC included (anon inherits PUBLIC).
  if has_function_privilege('anon', f, 'EXECUTE') then
    raise exception 'G2: anon can execute record_glass_pour';
  end if;
  if has_function_privilege('authenticated', f, 'EXECUTE') then
    raise exception 'G2: authenticated can execute record_glass_pour';
  end if;
  if exists (select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
              where p.oid = f::regprocedure and a.grantee = 0 and a.privilege_type = 'EXECUTE') then
    raise exception 'G2: PUBLIC still holds EXECUTE on record_glass_pour';
  end if;
  -- G3: the gateway's role still can.
  if not has_function_privilege('service_role', f, 'EXECUTE') then
    raise exception 'G3: service_role lost EXECUTE on record_glass_pour';
  end if;
  -- G4: still SECURITY INVOKER (the grant change must not touch it).
  if (select prosecdef from pg_proc where oid = f::regprocedure) then
    raise exception 'G4: record_glass_pour became SECURITY DEFINER';
  end if;
end $$;
