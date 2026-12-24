-- ADR 0442, part two: the titles the old rule already built are built again.
--
-- The reviewed library change was written to production on 2026-12-23 04:28 UTC,
-- before 20291222100000 was merged. Its test batch set the agreed titles, the old
-- trigger overwrote them, and the rest was written without. Measured the same
-- day, reading only: 2,955 wines written, all with a title built from the region;
-- 794 of those titles named their appellation before the write and no longer do.
--
-- 20291222100000 on its own repairs none of them, because it builds a title only
-- when its facts would build a different one. This rebuilds the rest, once.

CREATE FUNCTION public.rebuild_wine_titles(p_tag text)
RETURNS integer
LANGUAGE plpgsql
SET search_path TO 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
  n integer;
BEGIN
  WITH live AS (
    SELECT m.id, m.vintage, m.producer, m.name, m.appellation, m.sub_region,
           m.region, m.country, m.display_name AS old_title,
           -- The review took the grape out of a name that has its own ("Juvenile
           -- Zinfandel" -> "Juvenile"). The agreed title still says it when the
           -- label did, so read what the label said from the repair log. Only
           -- when it named ONE grape: "Obaideh/Merwah" is not an Obaideh.
           (SELECT min(btrim(g.grape))
              FROM (SELECT l.field_changes -> 'name' ->> 'old' AS label
                      FROM public.wine_repair_log l
                     WHERE l.wine_id = m.id
                       AND l.repaired_by = 'wine-library-review-2026-12-22'
                     ORDER BY l.repaired_at DESC LIMIT 1) was,
                   string_to_table(m.grape_variety, ',') AS g(grape)
             WHERE m.grape_variety !~ ',.*,'
               AND public.wine_normalize_text(g.grape) <> ''
               AND string_to_array(public.wine_normalize_text(g.grape), ' ')
                   <@ string_to_array(public.wine_normalize_text(was.label), ' ')
             HAVING count(*) = 1) AS sold_as
      FROM public.master_wine_library m
     WHERE m.deleted_at IS NULL
       AND m.superseded_by IS NULL
       AND m.beverage_kind = 'wine'
       -- Only a title the OLD rule built. One a person or a later write set on
       -- purpose is not this function's to change, and a second run finds none.
       AND m.display_name = public.wine_display_name(
             m.vintage, m.producer::text, m.name::text, m.region::text, m.country::text)
  ), todo AS (
    SELECT l.id, l.old_title,
           public.wine_display_name(
             l.vintage, l.producer,
             CASE WHEN l.sold_as IS NOT NULL
                   AND NOT string_to_array(public.wine_normalize_text(l.sold_as), ' ')
                       <@ string_to_array(public.wine_normalize_text(
                            concat_ws(' ', l.producer, l.name, l.appellation)), ' ')
                  THEN l.name || ' ' || l.sold_as ELSE l.name END,
             l.appellation, l.sub_region, l.region, l.country) AS new_title
      FROM live l
  ), done AS (
    UPDATE public.master_wine_library m
       SET display_name = t.new_title
      FROM todo t
     WHERE m.id = t.id AND t.new_title IS NOT NULL AND t.new_title <> t.old_title
       -- not a row somebody edited while this ran
       AND m.display_name = t.old_title
    RETURNING m.id
  )
  -- Old and new title of every wine, so any of them can be put back.
  INSERT INTO public.wine_repair_log (wine_id, field_changes, repaired_by)
  SELECT t.id,
         jsonb_build_object('display_name',
           jsonb_build_object('old', t.old_title, 'new', t.new_title)),
         p_tag
    FROM todo t JOIN done d ON d.id = t.id;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END;
$function$;

COMMENT ON FUNCTION public.rebuild_wine_titles(text) IS
  'Rebuilds the title of every live wine whose title is still the one the old '
  'region rule built (ADR 0442). Logs old and new to wine_repair_log under '
  'p_tag. Changes display_name, and so the search text and updated_at; a second '
  'run changes nothing.';

REVOKE ALL ON FUNCTION public.rebuild_wine_titles(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rebuild_wine_titles(text) TO service_role;

-- About 3,500 rows, each with its search index entry.
SET LOCAL statement_timeout = '300s';
SELECT public.rebuild_wine_titles('wine-titles-adr-0442');
