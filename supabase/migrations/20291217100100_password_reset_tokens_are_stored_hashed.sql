-- Password-reset tokens are stored hashed (access-control audit AC-06).
--
-- WHY
-- ---
-- public.password_resets.token was a uuid with DEFAULT gen_random_uuid(), kept
-- and compared in clear: the column WAS the credential, so any read of the
-- table (a backup, a replica, a service-role leak) was a way into every
-- account with a pending reset. The gateway now generates the token, mails it,
-- and stores only sha256(lower(token)) in token_hash; it claims a link with one
-- conditional UPDATE ... WHERE token_hash = $1 AND used_at IS NULL (see
-- AuthService#resetPassword), so single use is the database's decision.
--
-- WHAT IT DOES
-- ------------
--   1. adds token_hash (hex sha256), backfills it from the clear token for
--      every existing row, then makes it NOT NULL and UNIQUE;
--   2. drops the default on token and makes it nullable, so a new row can no
--      longer carry a clear token;
--   3. nulls the clear token on every existing row. Reset links live one hour
--      (the column default from 20260805115406, untouched here), so the only
--      cost is that a link mailed in the minutes around the deploy must be
--      requested again.
--
-- DEPLOY SKEW (read before merging): the gateway and this migration do not land
-- in one instant. Old gateway + this migration: reset links fail until the new
-- gateway is up (insert has no token_hash, so NOT NULL refuses the row loudly,
-- the caller still sees the generic "sent"). New gateway + no migration: the
-- insert names a column that is not there and fails the same way. Both are
-- bounded by the deploy window and neither exposes anything.
--
-- ROLLBACK: reverting only the gateway is NOT enough. The old gateway inserts
-- without token_hash and relies on token's default, but after this migration
-- token has no default and token_hash is NOT NULL, so a reverted gateway fails
-- every reset request (the caller still sees the generic "sent"). Rolling back
-- needs a schema change too: put DEFAULT gen_random_uuid() back on token and
-- drop NOT NULL on token_hash (or give it a default). Links mailed before the
-- rollback stay dead either way, since their clear tokens are nulled below.
-- The token column is kept (nullable, unused) only so that rollback can reuse
-- it; a later migration can drop it.

ALTER TABLE public.password_resets
    ADD COLUMN IF NOT EXISTS token_hash text;

UPDATE public.password_resets
   SET token_hash = encode(sha256(convert_to(lower(token::text), 'UTF8')), 'hex')
 WHERE token_hash IS NULL
   AND token IS NOT NULL;

ALTER TABLE public.password_resets
    ALTER COLUMN token_hash SET NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_password_resets_token_hash
    ON public.password_resets (token_hash);

ALTER TABLE public.password_resets
    ALTER COLUMN token DROP DEFAULT,
    ALTER COLUMN token DROP NOT NULL;

UPDATE public.password_resets SET token = NULL WHERE token IS NOT NULL;

DO $$
DECLARE
    clear_left   bigint;
    unhashed     bigint;
    token_def    text;
    token_null   text;
    hash_unique  boolean;
BEGIN
    SELECT count(*) INTO clear_left FROM public.password_resets WHERE token IS NOT NULL;
    IF clear_left <> 0 THEN
        RAISE EXCEPTION 'password_resets: % rows still hold a clear token', clear_left;
    END IF;

    SELECT count(*) INTO unhashed FROM public.password_resets WHERE token_hash IS NULL;
    IF unhashed <> 0 THEN
        RAISE EXCEPTION 'password_resets: % rows have no token_hash', unhashed;
    END IF;

    SELECT column_default, is_nullable INTO token_def, token_null
      FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'password_resets' AND column_name = 'token';
    IF token_def IS NOT NULL THEN
        RAISE EXCEPTION 'password_resets.token still has a default: %', token_def;
    END IF;
    IF token_null <> 'YES' THEN
        RAISE EXCEPTION 'password_resets.token should be nullable';
    END IF;

    SELECT EXISTS (
        SELECT 1 FROM pg_indexes
         WHERE schemaname = 'public'
           AND tablename = 'password_resets'
           AND indexname = 'idx_password_resets_token_hash'
           AND indexdef ILIKE 'CREATE UNIQUE INDEX%'
    ) INTO hash_unique;
    IF NOT hash_unique THEN
        RAISE EXCEPTION 'password_resets.token_hash has no unique index';
    END IF;
END $$;
