-- r113 invoices-r113-g7, ADR 0353 condition 7: the (seating, check) pairs a
-- closed till check marked Paid. The gateway inserts a pair with ON CONFLICT
-- DO NOTHING and marks the seating only when the insert inserted, so two
-- ingests of one check at once mark once, a re-send after an undo does
-- nothing, and the other half of a split bill (a second check) may mark the
-- same seating again. The table is also the seating -> checks link
-- (DD-r111-41 PR2: each seating's checks).
--
-- Both keys carry the house: a seating of one house can never be paired with
-- another house's check (composite FKs on (id, restaurant_id)).

-- pos_checks.id is the primary key, so (id, restaurant_id) is unique already;
-- the index makes it a target for the house-carrying foreign key.
CREATE UNIQUE INDEX IF NOT EXISTS uq_pos_checks_id_restaurant
  ON public.pos_checks (id, restaurant_id);

CREATE TABLE IF NOT EXISTS public.floor_seating_checks (
  seating_id uuid NOT NULL,
  check_id uuid NOT NULL,
  restaurant_id uuid NOT NULL REFERENCES public.restaurants(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_floor_seating_checks_pair UNIQUE (seating_id, check_id),
  CONSTRAINT fk_floor_seating_checks_seating FOREIGN KEY (seating_id, restaurant_id)
    REFERENCES public.floor_seatings (id, restaurant_id) ON DELETE CASCADE,
  CONSTRAINT fk_floor_seating_checks_check FOREIGN KEY (check_id, restaurant_id)
    REFERENCES public.pos_checks (id, restaurant_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_floor_seating_checks_check
  ON public.floor_seating_checks (check_id);
CREATE INDEX IF NOT EXISTS idx_floor_seating_checks_house
  ON public.floor_seating_checks (restaurant_id, created_at DESC);

ALTER TABLE public.floor_seating_checks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.floor_seating_checks FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.floor_seating_checks TO service_role;
-- The gateway's role, as every floor table has it
-- (20270302100000_the_floor_keeps_its_own_record.sql).
DROP POLICY IF EXISTS floor_seating_checks_service_role ON public.floor_seating_checks;
CREATE POLICY floor_seating_checks_service_role ON public.floor_seating_checks
  FOR ALL TO service_role USING (true) WITH CHECK (true);

COMMENT ON TABLE public.floor_seating_checks IS
  'ADR 0353 condition 7: each (seating, check) pair a closed till check marked '
  'Paid. Written only by the gateway (service_role), insert-on-conflict-do-nothing; '
  'the mark happens only when the insert inserted.';
