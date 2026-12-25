-- A house can be linked to its Toast restaurant.
--
-- toast.service.ts resolveRestaurantId finds the house of a signed Toast event
-- by restaurants.toast_restaurant_guid. No migration ever created the column
-- (only services/database/migrations_archive/007 did), so the read failed with
-- 42703 and every signed event was answered 503, which asks Toast to send it
-- again. With the column, a guid no house carries is "no row", and the event is
-- answered 200 and dropped.
--
-- WHO CAN SET IT. The guid decides whose stock a Toast sale draws, so no house
-- may name another's. restaurants has RLS on with no policy and no grant to
-- anon or authenticated (20260825210000), and no gateway route writes this
-- column: only service_role, by hand, after the guid was checked with Toast.
-- The unique index makes a second house claiming a linked guid an error.

ALTER TABLE public.restaurants
  ADD COLUMN IF NOT EXISTS toast_restaurant_guid text;

ALTER TABLE public.restaurants
  DROP CONSTRAINT IF EXISTS restaurants_toast_guid_is_stated;
ALTER TABLE public.restaurants
  ADD CONSTRAINT restaurants_toast_guid_is_stated
  CHECK (toast_restaurant_guid IS NULL
         OR (toast_restaurant_guid <> '' AND toast_restaurant_guid = btrim(toast_restaurant_guid)));

CREATE UNIQUE INDEX IF NOT EXISTS restaurants_toast_restaurant_guid_key
  ON public.restaurants (toast_restaurant_guid)
  WHERE toast_restaurant_guid IS NOT NULL;

COMMENT ON COLUMN public.restaurants.toast_restaurant_guid IS
  'The Toast restaurant whose signed webhooks are this house''s (toast.service.ts '
  'resolveRestaurantId). NULL: not linked, its events are answered and dropped. '
  'It decides whose stock a sale draws: set by hand with service_role only, '
  'never from a house''s own request.';

DO $$
BEGIN
  IF has_column_privilege('anon', 'public.restaurants', 'toast_restaurant_guid', 'SELECT, INSERT, UPDATE')
     OR has_column_privilege('authenticated', 'public.restaurants', 'toast_restaurant_guid', 'SELECT, INSERT, UPDATE') THEN
    RAISE EXCEPTION 'restaurants.toast_restaurant_guid is open to anon or authenticated';
  END IF;
END $$;
