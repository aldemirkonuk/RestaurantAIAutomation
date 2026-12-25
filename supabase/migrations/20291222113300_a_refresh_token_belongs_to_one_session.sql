-- A refresh token belongs to one session, and a session ends (ADR 0406).
--
-- WHAT THIS IS
-- ------------
-- One row per signed-in session ("refresh family"). Every refresh token the
-- gateway signs names its row (`fid`) and a one-time id (`jti`). The row holds
-- the id of the one refresh token that may be used next (`current_jti`); using
-- it moves the row on to a new id (rotation). Presenting an id the row has
-- already moved past is a reuse: the whole session is revoked, because two
-- parties now hold the same session. The one exception is the id the row moved
-- past less than 30 seconds ago (`previous_jti`, `rotated_at`): two tabs or two
-- requests racing on one token, not a theft.
--
-- `absolute_expires_at` is `auth_time` + 30 days: no amount of refreshing
-- keeps a session past it (the red-team note on AC-01, 2026-12-04: the chain
-- had no end). Logout revokes the row named by the access token; a password
-- change revokes every row of the person (ADR 0225's session version already
-- refuses their tokens; this keeps the table truthful).
--
-- `legacy_token_sha256`: a refresh token signed before this file names no row.
-- The first time one is presented the gateway adopts it into a new row keyed
-- by the token's SHA-256, so each such token is adopted at most once; a second
-- presentation is a reuse. Those tokens expire on their own seven days after
-- they were signed, and the column is then dead weight to drop.
--
-- The gateway writes this table with the service role only. RLS on, no grant
-- to anon or authenticated, a service_role policy, in this file.
--
-- Additive and idempotent. No BEGIN/COMMIT: the CLI wraps each file.

CREATE TABLE IF NOT EXISTS public.auth_refresh_families (
  family_id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES public.users(user_id) ON DELETE CASCADE,
  current_jti UUID NOT NULL,
  previous_jti UUID,
  rotated_at TIMESTAMPTZ,
  auth_time TIMESTAMPTZ NOT NULL,
  absolute_expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_used_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  revoked_reason TEXT,
  legacy_token_sha256 TEXT,
  CONSTRAINT ck_auth_refresh_families_lifetime
    CHECK (absolute_expires_at > auth_time),
  CONSTRAINT ck_auth_refresh_families_revoked_reason
    CHECK (revoked_reason IS NULL OR revoked_reason IN ('logout', 'reuse', 'password', 'expired')),
  CONSTRAINT ck_auth_refresh_families_revoked_pair
    CHECK ((revoked_at IS NULL) = (revoked_reason IS NULL)),
  CONSTRAINT ck_auth_refresh_families_rotation_pair
    CHECK ((previous_jti IS NULL) = (rotated_at IS NULL)),
  CONSTRAINT ck_auth_refresh_families_legacy_hash
    CHECK (legacy_token_sha256 IS NULL OR legacy_token_sha256 ~ '^[0-9a-f]{64}$')
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_auth_refresh_families_legacy_token
  ON public.auth_refresh_families (legacy_token_sha256)
  WHERE legacy_token_sha256 IS NOT NULL;
-- A password change revokes every live row of one person.
CREATE INDEX IF NOT EXISTS idx_auth_refresh_families_live_user
  ON public.auth_refresh_families (user_id)
  WHERE revoked_at IS NULL;

ALTER TABLE public.auth_refresh_families ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS auth_refresh_families_service_role ON public.auth_refresh_families;
CREATE POLICY auth_refresh_families_service_role ON public.auth_refresh_families
  FOR ALL TO service_role USING (true) WITH CHECK (true);
REVOKE ALL ON public.auth_refresh_families FROM PUBLIC, anon, authenticated;
-- Said, not left to the default privileges: without it every sign-in is refused.
GRANT SELECT, INSERT, UPDATE, DELETE ON public.auth_refresh_families TO service_role;

COMMENT ON TABLE public.auth_refresh_families IS
  'One signed-in session (ADR 0406). current_jti is the one refresh token that may be used next; an older one revokes the session (reuse), except previous_jti within 30 s of rotated_at. absolute_expires_at = auth_time + 30 days. RLS on, service_role only.';

-- Shape assertions. Reads the catalogue only; writes no row.
DO $$
DECLARE
  t regclass := to_regclass('public.auth_refresh_families');
  r text;
BEGIN
  IF t IS NULL THEN
    RAISE EXCEPTION 'auth_refresh_families was not created';
  END IF;
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = t) THEN
    RAISE EXCEPTION 'auth_refresh_families must have row level security on';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policy
                 WHERE polrelid = t AND polname = 'auth_refresh_families_service_role') THEN
    RAISE EXCEPTION 'auth_refresh_families_service_role policy was not created';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_policy WHERE polrelid = t
               AND polname <> 'auth_refresh_families_service_role') THEN
    RAISE EXCEPTION 'auth_refresh_families must carry the service_role policy only';
  END IF;
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r)
       AND (has_table_privilege(r, t, 'SELECT')
            OR has_table_privilege(r, t, 'INSERT')
            OR has_table_privilege(r, t, 'UPDATE')
            OR has_table_privilege(r, t, 'DELETE')) THEN
      RAISE EXCEPTION 'auth_refresh_families must grant nothing to %', r;
    END IF;
  END LOOP;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint c
    WHERE c.conrelid = t AND c.contype = 'f'
      AND c.confrelid = to_regclass('public.users') AND c.confdeltype = 'c'
  ) THEN
    RAISE EXCEPTION 'auth_refresh_families.user_id must reference public.users ON DELETE CASCADE';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_index
                 WHERE indrelid = t AND indisunique
                   AND indexrelid = to_regclass('public.uq_auth_refresh_families_legacy_token')) THEN
    RAISE EXCEPTION 'a legacy refresh token must be adoptable at most once (unique index missing)';
  END IF;
END $$;
