-- A wine's display name shows its appellation, not its region.
--
-- Why: the 2026-12-22 library review (wine_repair_log.repaired_by =
-- 'wine-library-review-2026-12-22') made region one level everywhere -- the
-- state for US wines -- and moved finer places (Napa Valley, Russian River
-- Valley, Puligny-Montrachet) into appellation. Built from region, many live
-- names read "... California" / "... Burgundy" where the label says the
-- appellation (counts in ADR 0434). Founder ruling 2026-12-23: "Show appellation".
--
-- Rules (measured against production before writing, see the ADR):
--   * place = appellation when it is usable, else region; 'Unknown' = absent.
--   * an appellation is NOT usable when it reads like a note or scraper
--     leftover: pattern characters ([ ] { } + | \ * ^ $ ? ;), a hedge or
--     filler word (or, depending, likely, possibly, probably, perhaps, maybe,
--     unknown, appellation, regional, equivalent), or over 60 characters.
--     Such rows fall back to region (PR #3365 audit: 21 live rows held raw
--     regex like "USA Appellation[: ]+([A-Z][a-zA-Z ]+)").
--   * every parenthetical and a quality-class word at either end are dropped
--     for display: "Napa Valley AVA" -> "Napa Valley". If nothing usable is
--     left, region is used.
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
  -- An appellation is usable only when it reads like a place, not like a
  -- note or leftover scraper text: no pattern characters, no hedge words,
  -- no "Appellation"/"Unknown"/"Regional" filler, at most 60 characters.
  usable AS (
    SELECT CASE
      WHEN a.a <> ''
           AND length(a.a) <= 60
           AND a.a !~ '[][?;{}+|\\*^$]'
           AND a.a !~* '(^|[\s(])or\s'
           AND a.a !~* '\m(depending|likely|possibly|probably|perhaps|maybe|unknown|appellation|regional|equivalent)\M'
        THEN a.a
    END AS a
    FROM app a
  ),
  -- Drop every parenthetical, then a class word at either end.
  stripped AS (
    SELECT btrim(regexp_replace(regexp_replace(regexp_replace(
             coalesce(u.a, ''),
             '\s*\([^)]*\)', '', 'g'),
             '(?i)(^|\s+)(AOC|AOP|AC|DOCG|DOCa|DOQ|DOC|DOP|DO|DOK|IGP|IGT|PGI|PDO|AVA|DAC|VQA|GI|WO)\s*$', ''),
             '(?i)^(AOC|AOP|DOCG|DOC|IGP|IGT|AVA)\s+', '')) AS a
    FROM usable u
  ),
  place AS (
    SELECT CASE
      WHEN s.a <> '' AND s.a ~ '[[:alpha:]]'
        THEN s.a
      WHEN lower(btrim(coalesce(p_region, ''))) NOT IN ('', 'unknown')
        THEN btrim(p_region)
    END AS place
    FROM stripped s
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

COMMENT ON FUNCTION public.wine_display_name(integer, text, text, text, text, text) IS
  'Display name: vintage, producer (unless the name says it), name, place. Place = a usable appellation (class word and parentheticals dropped), else region. ADR 0434.';

-- Backfill: touch only rows whose name changes (soft-deleted rows included,
-- so a restored row already carries the new name); the trigger recomputes
-- display_name and search_vector from the row itself.
UPDATE public.master_wine_library
   SET display_name = public.wine_display_name(vintage, producer, name, region, country, appellation)
 WHERE display_name IS DISTINCT FROM
       public.wine_display_name(vintage, producer, name, region, country, appellation);
