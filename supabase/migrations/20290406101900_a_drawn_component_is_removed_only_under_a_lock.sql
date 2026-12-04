-- r112 inventory-7 (g2): removing a house-made component and saving a recipe
-- that draws it can no longer both win.
--
-- r111 g2 refuses to take a component off the list while a current recipe
-- draws it, by a gateway read. A save that added a drawing line between that
-- read and the soft delete was not seen, and left a current recipe drawing a
-- dish nobody can open. The save checks the component is live with a plain
-- SELECT, so the same race ran the other way too.
--
-- The guard is two row locks on the component's dishes row:
--   * the remove takes it FOR UPDATE, then reads the drawing lines in a new
--     statement (READ COMMITTED: a fresh snapshot, taken after the lock), and
--     only then sets deleted_at;
--   * every inserted line that names a component takes it FOR KEY SHARE,
--     which waits for a remove holding FOR UPDATE and, once that commits,
--     re-reads the row and sees deleted_at.
-- So whichever comes second waits for the first and sees it. The loser says
-- the change happened while the person was editing.
--
-- The refusal itself stays the gateway's (DD-r111-59 rejected a trigger for
-- it); the trigger below is only the save side's lock and re-check, so the
-- 130-line recipe_insert_lines is not copied again.

CREATE OR REPLACE FUNCTION public.recipe_line_component_still_live()
RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM 1 FROM public.dishes d
   WHERE d.id = NEW.component_dish_id
     AND d.restaurant_id = NEW.restaurant_id
     AND d.deleted_at IS NULL
   FOR KEY SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Ingredient % (%) is made from something that was taken off the list while you were editing.', NEW.position, NEW.label
      USING ERRCODE = 'RCP00', HINT = 'component_removed';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS recipe_lines_component_still_live ON public.recipe_lines;
CREATE TRIGGER recipe_lines_component_still_live
  BEFORE INSERT ON public.recipe_lines
  FOR EACH ROW WHEN (NEW.component_dish_id IS NOT NULL)
  EXECUTE FUNCTION public.recipe_line_component_still_live();

-- The remove. 'missing': not a live dish of this house. 'drawn': a current
-- recipe of a live dish or drink draws it (level 1 only, as the gateway's
-- refusal). 'removed': taken off the list.
CREATE OR REPLACE FUNCTION public.remove_dish_if_undrawn(p_restaurant uuid, p_dish uuid)
RETURNS TABLE (outcome text, name text)
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE
  v_name text;
BEGIN
  SELECT d.name INTO v_name FROM public.dishes d
   WHERE d.id = p_dish AND d.restaurant_id = p_restaurant AND d.deleted_at IS NULL
   FOR UPDATE;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'missing'::text, NULL::text;
    RETURN;
  END IF;
  -- A new statement after the lock: a save that held the row has committed.
  IF EXISTS (
    SELECT 1 FROM public.recipe_lines l
      JOIN public.recipe_current_dish c ON c.version_id = l.version_id
      JOIN public.dishes o ON o.id = c.dish_id AND o.deleted_at IS NULL
     WHERE l.component_dish_id = p_dish AND l.restaurant_id = p_restaurant
    UNION ALL
    SELECT 1 FROM public.recipe_lines l
      JOIN public.recipe_current c ON c.version_id = l.version_id
      JOIN public.cocktails o ON o.id = c.cocktail_id AND o.deleted_at IS NULL
     WHERE l.component_dish_id = p_dish AND l.restaurant_id = p_restaurant
  ) THEN
    RETURN QUERY SELECT 'drawn'::text, v_name;
    RETURN;
  END IF;
  UPDATE public.dishes SET deleted_at = now(), updated_at = now()
   WHERE id = p_dish AND restaurant_id = p_restaurant;
  RETURN QUERY SELECT 'removed'::text, v_name;
END $$;

REVOKE ALL ON FUNCTION public.recipe_line_component_still_live() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.remove_dish_if_undrawn(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.remove_dish_if_undrawn(uuid, uuid) TO service_role;
