-- A house keys its own till (r114 onboarding-r114-g1).
--
-- WHY
-- ---
-- A till could only send sales live once an operator set an env secret
-- (pos-hub.service.ts resolveWebhookSecret: per connection, per provider,
-- legacy global). A per-provider secret is shared by every house on that
-- provider, so it can never be handed to one house: holding it would sign
-- sales for another. The house now mints its own key from /house.
--
-- WHAT
-- ----
-- One key per house. secret_enc is the AES-256-GCM payload written by the
-- gateway's TokenCryptoService (never the secret itself), so a read of this
-- table does not sign a sale. provider is the door the key opens; another
-- provider's sales fall through to the env rungs below it. rotated_at is set
-- when the owner replaces the key (the row is overwritten, the old secret is
-- gone).
--
-- ACCESS
-- ------
-- RLS on, no policy, every client grant revoked: only the gateway (service
-- role) reads or writes it, and the owner and the house come from the verified
-- token there (scripts/check_new_tables_are_locked_down.py).

CREATE TABLE IF NOT EXISTS public.pos_webhook_keys (
  restaurant_id uuid PRIMARY KEY
    REFERENCES public.restaurants(id) ON DELETE CASCADE,
  provider text NOT NULL CHECK (provider ~ '^[a-z0-9_]{1,40}$'),
  secret_enc text NOT NULL CHECK (secret_enc LIKE 'v1.%'),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  rotated_at timestamptz
);

COMMENT ON TABLE public.pos_webhook_keys IS
  'One till signing key per house, encrypted by the gateway (TokenCryptoService). Service role only.';

ALTER TABLE public.pos_webhook_keys ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.pos_webhook_keys FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.pos_webhook_keys TO service_role;
