-- A wine's display name shows its appellation, not its region.
--
-- Why: the 2026-12-22 library review (wine_repair_log.repaired_by =
-- 'wine-library-review-2026-12-22') made region one level everywhere -- the
-- state for US wines -- and moved finer places (Napa Valley, Russian River
-- Valley, Puligny-Montrachet) into appellation. Built from region, 2,943 of
-- 3,808 live names would read "... California" / "... Burgundy" where the
-- label says the appellation. Founder ruling 2026-12-23: "Show appellation".
--
-- Rules (measured against production before writing, see the ADR):
--   * place = appellation when it is usable, else region; 'Unknown' = absent.
--   * an appellation is NOT usable when it reads like a researcher's note
--     (contains ? ; or " or ", or is longer than 60 characters) -- 73 live
--     rows carried such text on 2026-12-23; they fall back to region.
--   * a trailing parenthetical and the quality-class word are dropped for
--     display: "Napa Valley AVA" -> "Napa Valley", "Champagne Grand Cru AOC
--     (Ambonnay)" -> "Champagne Grand Cru".
--   * the place is left out when the wine's name already says it, ignoring
--     class words -- "Travaglini Gattinara" + "Gattinara DOCG" prints
--     Gattinara once.
-- Producer suppression, the vintage-prefix strip and the own-country strip
-- are unchanged from 20260817040000.

DROP FUNCTION IF EXISTS public.wine_display_name(integer, text, text, text, text);

CREATE OR REPLACE FUNCTION public.wine_display_name(
  p_vintage integer, p_producer text, p_name text, p_region text,
  p_country text DEFAULT NULL::text, p_appellation text DEFAULT NULL::text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE
 SET search_path TO 'public', 'extensions', 'pg_temp'
AS $function$
  WITH app AS (
    SELECT btrim(coalesce(p_appellation, '')) AS a
  ),
  place AS (
    SELECT CASE
      WHEN a.a <> '' AND lower(a.a) <> 'unknown'
           AND a.a !~ '[?;]' AND a.a !~* '\sor\s' AND length(a.a) <= 60
        THEN btrim(regexp_replace(
               regexp_replace(a.a, '\s*\(.*\)\s*$', ''),
               '(?i)\s+(AOC|AOP|AC|DOCG|DOCa|DOQ|DOC|DOP|DO|DOK|IGP|IGT|PGI|PDO|AVA|DAC|VQA|GI|WO)\s*$', ''))
      WHEN lower(btrim(coalesce(p_region, ''))) NOT IN ('', 'unknown')
        THEN btrim(p_region)
    END AS place
    FROM app a
  ),
  cleaned AS (
    SELECT regexp_replace(
        btrim(coalesce(p_name, '')),
        '(?i)\s+' || regexp_replace(coalesce(p_country, ''), '[^A-Za-z ]', '', 'g') || '\s*$',
        '') AS name_stage1
  ),
  cleaned2 AS (
    SELECT regexp_replace(name_stage1, '^\s*(19|20)\d{2}\s+', '') AS name_clean FROM cleaned
  ),
  words AS (
    SELECT
      c.name_clean,
      nullif(p.place, '') AS place,
      array_remove(string_to_array(public.wine_normalize_text(c.name_clean), ' '), '') AS name_words,
      array_remove(string_to_array(
        public.wine_strip_trade_words(public.wine_normalize_text(p_producer)), ' '), '') AS producer_distinctive,
      array(SELECT w FROM unnest(array_remove(string_to_array(public.wine_normalize_text(p.place), ' '), '')) w
            WHERE w NOT IN ('aoc','aop','ac','doc','docg','do','doca','doq','dop','dok','igp','igt','pgi','pdo',
                            'ava','dac','vqa','gi','wo','grand','cru','premier','1er')) AS place_words
    FROM cleaned2 c, place p
  ),
  decide AS (
    SELECT
      w.name_clean, w.place,
      (cardinality(w.producer_distinctive) > 0
         AND w.producer_distinctive <@ w.name_words) AS suppress_producer,
      (w.place IS NULL
         OR (cardinality(w.place_words) > 0 AND w.place_words <@ w.name_words)) AS suppress_place
    FROM words w
  )
  SELECT nullif(btrim(regexp_replace(
      concat_ws(' ',
        nullif(p_vintage::text, ''),
        CASE WHEN NOT d.suppress_producer THEN nullif(btrim(p_producer), '') END,
        nullif(d.name_clean, ''),
        CASE WHEN NOT d.suppress_place THEN d.place END),
      '\s+', ' ', 'g')), '')
  FROM decide d;
$function$;

CREATE OR REPLACE FUNCTION public.master_wine_library_set_search_vector()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'extensions', 'pg_temp'
AS $function$
BEGIN
    NEW.display_name := public.wine_display_name(
        NEW.vintage, NEW.producer, NEW.name, NEW.region, NEW.country, NEW.appellation
    );
    NEW.search_vector :=
        to_tsvector('english',
            COALESCE(NEW.name, '') || ' ' ||
            COALESCE(NEW.producer, '') || ' ' ||
            COALESCE(NEW.region, '') || ' ' ||
            COALESCE(NEW.grape_variety, '') || ' ' ||
            -- display_name now carries the appellation, so searching
            -- "Russian River" finds wines whose region is "California".
            COALESCE(NEW.display_name, '')
        );
    RETURN NEW;
END;
$function$;

-- Backfill: touch only rows whose name changes; the trigger recomputes
-- display_name and search_vector from the row itself.
UPDATE public.master_wine_library
   SET display_name = public.wine_display_name(vintage, producer, name, region, country, appellation)
 WHERE display_name IS DISTINCT FROM
       public.wine_display_name(vintage, producer, name, region, country, appellation);
