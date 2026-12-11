-- A mixed-case paper line splits into the goods it holds (r111 invoices-r111-g5).
--
-- "Mixed case x1 180.00" covering 6 Malbec and 6 Chardonnay met ONE order line
-- (line-matcher.ts is one-to-one; procurement_document_lines has one
-- order_line_id): one good got 12 bottles at 15.00 and the other's order line
-- read as not invoiced. The paper's line stays as printed, because its line_no
-- is what every citation names (ADR 0104); parts sit under it.
--
-- INVARIANTS (also held in apps/api-gateway/src/procurement/documents/line-parts.ts):
--   1. sum(part bottles) = the line's qty_bottles;
--   2. sum(part amounts) = the line's line_total, or every amount is null when
--      the line prints no total;
--   3. every part is of the line's house: composite keys on the document, the
--      line, the good and the order line, so another house's id cannot be named;
--   4. a line whose bottles or total change loses its split (trigger), so a
--      stored split always adds up to the line it splits.
--
-- ADDITIVE: one table, three unique indexes on parents (each over a column
-- that is already the primary key or a unique pair, so no row can violate
-- them), one function to write a split whole, one trigger. No row is written.
set local statement_timeout = '120s';

CREATE UNIQUE INDEX IF NOT EXISTS procurement_documents_id_restaurant_key
  ON public.procurement_documents (id, restaurant_id);
CREATE UNIQUE INDEX IF NOT EXISTS procurement_document_lines_doc_line_house_key
  ON public.procurement_document_lines (document_id, line_no, restaurant_id);
CREATE UNIQUE INDEX IF NOT EXISTS restaurant_inventory_id_restaurant_key
  ON public.restaurant_inventory (id, restaurant_id);
CREATE UNIQUE INDEX IF NOT EXISTS procurement_order_items_id_restaurant_key
  ON public.procurement_order_items (id, restaurant_id);

CREATE TABLE IF NOT EXISTS public.procurement_line_parts (
  document_id   uuid NOT NULL,
  line_no       integer NOT NULL,
  part_no       integer NOT NULL CHECK (part_no >= 1),
  restaurant_id uuid NOT NULL,
  inventory_id  uuid,
  order_line_id uuid,
  qty_bottles   integer NOT NULL CHECK (qty_bottles >= 1),
  amount        numeric(12,2),
  amount_source varchar(10) CHECK (amount_source IN ('printed', 'shared')),
  created_by    uuid,
  created_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (document_id, line_no, part_no),
  CONSTRAINT procurement_line_parts_names_a_good
    CHECK (inventory_id IS NOT NULL OR order_line_id IS NOT NULL),
  CONSTRAINT procurement_line_parts_money_says_its_source
    CHECK ((amount IS NULL) = (amount_source IS NULL)),
  CONSTRAINT procurement_line_parts_document_house_fkey
    FOREIGN KEY (document_id, restaurant_id)
    REFERENCES public.procurement_documents (id, restaurant_id) ON DELETE CASCADE,
  CONSTRAINT procurement_line_parts_line_fkey
    FOREIGN KEY (document_id, line_no, restaurant_id)
    REFERENCES public.procurement_document_lines (document_id, line_no, restaurant_id)
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT procurement_line_parts_inventory_house_fkey
    FOREIGN KEY (inventory_id, restaurant_id)
    REFERENCES public.restaurant_inventory (id, restaurant_id) ON DELETE SET NULL (inventory_id),
  CONSTRAINT procurement_line_parts_order_line_house_fkey
    FOREIGN KEY (order_line_id, restaurant_id)
    REFERENCES public.procurement_order_items (id, restaurant_id) ON DELETE SET NULL (order_line_id)
);

-- Each part meets its own order line: one order line, one part, per document.
CREATE UNIQUE INDEX IF NOT EXISTS procurement_line_parts_one_part_per_order_line
  ON public.procurement_line_parts (document_id, order_line_id)
  WHERE order_line_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS procurement_line_parts_house
  ON public.procurement_line_parts (restaurant_id, document_id);

COMMENT ON TABLE public.procurement_line_parts IS
  'The goods a mixed-case paper line holds (r111 invoices-r111-g5). Readers use the parts in place of the line wherever they exist. sum(qty_bottles) = the line''s qty_bottles and sum(amount) = its line_total (largest remainder by bottles, or the paper''s printed per-part prices). Written whole by set_procurement_line_parts; cleared when the line''s bottles or total change.';
COMMENT ON COLUMN public.procurement_line_parts.amount IS
  'This part''s share of the line total, exact to the cent. NULL when the line prints no total: unknown, never 0.';

ALTER TABLE public.procurement_line_parts ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS procurement_line_parts_service_role ON public.procurement_line_parts;
CREATE POLICY procurement_line_parts_service_role ON public.procurement_line_parts
  FOR ALL TO service_role USING (true) WITH CHECK (true);
REVOKE ALL ON public.procurement_line_parts FROM anon, authenticated;

-- Write a line's split whole, or clear it with an empty array. One statement
-- deletes and one inserts, inside one function call, under a lock on the line,
-- so two people splitting the same line at once leave one whole split, never a
-- mix. The sums are checked here again, so no caller can store a split that
-- does not add up.
CREATE OR REPLACE FUNCTION public.set_procurement_line_parts(
  p_restaurant_id uuid,
  p_document_id uuid,
  p_line_no integer,
  p_parts jsonb,
  p_user_id uuid DEFAULT NULL
) RETURNS integer
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_line record;
  v_status text;
  v_n integer;
  v_bottles bigint;
  v_amounts integer;
  v_sum numeric;
BEGIN
  SELECT l.qty_bottles, l.line_total INTO v_line
    FROM public.procurement_document_lines l
   WHERE l.document_id = p_document_id AND l.line_no = p_line_no
     AND l.restaurant_id = p_restaurant_id
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'LINE_NOT_FOUND' USING ERRCODE = 'no_data_found';
  END IF;
  SELECT d.status INTO v_status FROM public.procurement_documents d
   WHERE d.id = p_document_id AND d.restaurant_id = p_restaurant_id;
  IF v_status IN ('verified', 'superseded', 'rejected') THEN
    RAISE EXCEPTION 'DOCUMENT_CLOSED:%', v_status USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;

  DELETE FROM public.procurement_line_parts
   WHERE document_id = p_document_id AND line_no = p_line_no;
  v_n := coalesce(jsonb_array_length(p_parts), 0);
  IF v_n = 0 THEN
    RETURN 0;
  END IF;
  IF v_n < 2 THEN
    RAISE EXCEPTION 'A split needs at least two goods' USING ERRCODE = 'check_violation';
  END IF;

  SELECT sum((e ->> 'qty_bottles')::integer),
         count(e ->> 'amount'),
         sum((e ->> 'amount')::numeric)
    INTO v_bottles, v_amounts, v_sum
    FROM jsonb_array_elements(p_parts) e;
  IF v_bottles <> v_line.qty_bottles THEN
    RAISE EXCEPTION 'The parts hold % bottles and the line holds %', v_bottles, v_line.qty_bottles
      USING ERRCODE = 'check_violation';
  END IF;
  IF v_line.line_total IS NULL AND v_amounts > 0 THEN
    RAISE EXCEPTION 'The line prints no total, so its parts carry no amount' USING ERRCODE = 'check_violation';
  END IF;
  IF v_line.line_total IS NOT NULL AND (v_amounts <> v_n OR v_sum <> v_line.line_total) THEN
    RAISE EXCEPTION 'The parts'' amounts add up to % and the line''s total is %', v_sum, v_line.line_total
      USING ERRCODE = 'check_violation';
  END IF;

  INSERT INTO public.procurement_line_parts
    (document_id, line_no, part_no, restaurant_id, inventory_id, order_line_id,
     qty_bottles, amount, amount_source, created_by)
  SELECT p_document_id, p_line_no, (e ->> 'part_no')::integer, p_restaurant_id,
         nullif(e ->> 'inventory_id', '')::uuid, nullif(e ->> 'order_line_id', '')::uuid,
         (e ->> 'qty_bottles')::integer, (e ->> 'amount')::numeric(12,2),
         nullif(e ->> 'amount_source', ''), p_user_id
    FROM jsonb_array_elements(p_parts) e;
  RETURN v_n;
END;
$$;
REVOKE ALL ON FUNCTION public.set_procurement_line_parts(uuid, uuid, integer, jsonb, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_procurement_line_parts(uuid, uuid, integer, jsonb, uuid)
  TO service_role;

-- A line whose bottles or total change no longer adds up to its parts, so the
-- split goes with the change; the review card then offers the split again.
CREATE OR REPLACE FUNCTION public.procurement_line_parts_follow_the_line()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.qty_bottles IS DISTINCT FROM OLD.qty_bottles
     OR NEW.line_total IS DISTINCT FROM OLD.line_total THEN
    DELETE FROM public.procurement_line_parts
     WHERE document_id = NEW.document_id AND line_no = NEW.line_no;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.procurement_line_parts_follow_the_line() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS procurement_line_parts_follow_the_line ON public.procurement_document_lines;
CREATE TRIGGER procurement_line_parts_follow_the_line
  AFTER UPDATE OF qty_bottles, line_total ON public.procurement_document_lines
  FOR EACH ROW EXECUTE FUNCTION public.procurement_line_parts_follow_the_line();
