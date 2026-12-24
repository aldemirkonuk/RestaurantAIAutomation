-- ADR 0442: a wine's title follows the agreed format, and a title that was set
-- on purpose stays.
--
-- The format (the founder's pick, 2026-12-20, "Parts once + full name"):
--
--     <producer> <name>, <appellation> <vintage>
--     Aldo Conterno Il Favot, Langhe Nebbiolo 2019
--
-- Why now. master_wine_library_set_search_vector() rebuilt display_name on
-- EVERY update, from the region. The library clean-up makes region one fixed
-- level per country (US: the state), so its first write would have turned
-- "2021 Post & Beam Cabernet Sauvignon Napa Valley" into "... California", and
-- would have thrown away the reviewed title the same write was setting.
-- Measured on production 2026-12-22, reading only: 140 of 140 wines whose
-- region names Napa say Napa in the title; 27 would after the region change.
--
-- This migration writes NO row; 20291222100100 rebuilds the titles that are
-- already there when it is merged. (The library clean-up itself was written on
-- 2026-12-23, before this was merged.)
--
-- `name` is still never rewritten and display_name is still never a match key.

-- wine_display_name() gains two arguments, so this is a second function beside
-- the five-argument one, not a replacement. The old one stays: the
-- rebuild in 20291222100100 uses it to recognise an old title, and
-- removing it is a separate step for the founder.

-- A place as a title may print it, or NULL. The quality mark is not part of the
-- place ("Napa Valley AVA" -> "Napa Valley"), 'Unknown' (and a bare 'Wine') is the word
-- for "not filled in", and text that is not a place name is not printed: live
-- appellations include "Stags Leap District ([A-Z][a-zA-Z ]+) +" and whole
-- sentences about a blend (read on 2026-12-22), and "Arneis di Alba or Roero"
-- or "Unknown/Regional" (read on 2026-12-23).
CREATE FUNCTION public.wine_title_place(p_place text)
RETURNS text
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path TO 'public', 'extensions', 'pg_temp'
AS $function$
  SELECT CASE
           WHEN lower(c.place) IN ('unknown', 'wine', 'vermouth', 'n/a', 'none', 'not specified', 'table wine', 'vino da tavola') OR length(c.place) > 60
             OR c.place ~ '[][(){};*+?|:]'
             -- a guess or a choice of places is a note, not a place. " or "
             -- needs its spaces ("Côte d'Or"), and only a leading "Regional"
             -- is filler ("Vinho Regional Lisboa" is a real one).
             OR c.place ~* '\sor(\s|$)|\s/\s|^(regional|an?)\M|\m(unknown|likely|possibly|probably|depending|various|appellation)\M'
             -- nor is a place whose own bracketed note takes it back: "Napa
             -- Valley AVA (... ~60% Sonoma, ~40% Napa)",
             -- "AVA Napa Valley (Although sourcing includes Sonoma, ...)"
             OR p_place ~* '\([^()]*\m(or|blend|both|multiple|depending|likely|although)\M'
             THEN NULL
           ELSE c.place
         END
  FROM (
    SELECT nullif(btrim(regexp_replace(regexp_replace(regexp_replace(
             coalesce(p_place, ''),
             '\([^()]*\)', ' ', 'g'),
             '\m(AOC|AOP|DOCG|DOCa|DOC|DOP|DO|IGT|IGP|AVA|PDO|PGI|GI)\M', ' ', 'g'),
             '\s+(?=[\s,])', '', 'g'), ' ,;-'), '') AS place
  ) c;
$function$;

COMMENT ON FUNCTION public.wine_title_place(text) IS
  'A place as a wine title may print it (ADR 0442): no quality mark, and NULL '
  'for Unknown or for text that is not a place name.';

REVOKE ALL ON FUNCTION public.wine_title_place(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.wine_title_place(text) TO service_role;

CREATE FUNCTION public.wine_display_name(
  p_vintage     integer,
  p_producer    text,
  p_name        text,
  p_appellation text,
  p_sub_region  text,
  p_region      text,
  p_country     text
)
RETURNS text
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path TO 'public', 'extensions', 'pg_temp'
AS $function$
  WITH cleaned AS (
    -- As before (20260817040000): drop the row's own country from the end of
    -- the name, then a leading year. Never a generic trailing-ALLCAPS rule: it
    -- turned "BORDEAUX BLEND" into "BORDEAUX".
    SELECT
      btrim(regexp_replace(
        regexp_replace(
          btrim(coalesce(p_name, '')),
          '(?i)\s+' || regexp_replace(coalesce(p_country, ''), '[^A-Za-z ]', '', 'g') || '\s*$',
          ''
        ),
        '^\s*(19|20)\d{2}\s+', ''
      ), ' ,;') AS nm,
      nullif(btrim(p_producer), '')          AS producer,
      public.wine_title_place(p_appellation) AS appellation,
      -- The sub-region stands in for an appellation that is not filled in. When
      -- one is there but is a note, scraper text or table wine, the sub-region
      -- cannot be trusted either: 9 such wines from California and Bordeaux say
      -- "Treviso", and a Napa and Sonoma blend says "Napa Valley" (read on
      -- 2026-12-23). The region is used.
      CASE WHEN public.wine_title_place(p_appellation) IS NOT NULL
             OR lower(btrim(coalesce(p_appellation, ''))) IN ('', 'unknown', 'wine', 'n/a', 'none', 'not specified')
           THEN public.wine_title_place(p_sub_region) END AS sub_region,
      public.wine_title_place(p_region)      AS region,
      public.wine_title_place(p_country)     AS country
  ),
  headed AS (
    -- The producer is left out when every distinctive word of it is already in
    -- the name (mirrors wineDisplayLabel in vendor-intel/wine-identity.ts).
    SELECT k.*,
      concat_ws(' ',
        CASE WHEN NOT (
               cardinality(pw.w) > 0
               AND pw.w <@ string_to_array(public.wine_normalize_text(k.nm), ' '))
             THEN k.producer END,
        nullif(k.nm, '')) AS head
    FROM cleaned k
    CROSS JOIN LATERAL (
      SELECT array_remove(string_to_array(
        public.wine_strip_trade_words(public.wine_normalize_text(k.producer)), ' '), '') AS w
    ) pw
  ),
  placed AS (
    -- The finest place known. When the head already says it, step up to the
    -- region once ("Alta Mora Etna Bianco, Sicily"), and say no place at all
    -- when the head says that too.
    SELECT h.head,
      string_to_array(public.wine_normalize_text(h.head), ' ') AS head_words,
      coalesce(h.appellation, h.sub_region, h.region, h.country) AS finest,
      CASE WHEN h.appellation IS NOT NULL THEN h.region END AS step_up
    FROM headed h
  )
  SELECT nullif(btrim(regexp_replace(
    p.head
      || coalesce(CASE WHEN p.head <> '' THEN ', ' ELSE '' END || CASE
           WHEN NOT string_to_array(public.wine_normalize_text(p.finest), ' ') <@ p.head_words
             THEN p.finest
           WHEN NOT string_to_array(public.wine_normalize_text(p.step_up), ' ') <@ p.head_words
             THEN p.step_up
         END, '')
      || coalesce(CASE WHEN NOT p_vintage::text = ANY (p.head_words)
                       THEN ' ' || p_vintage::text END, ''),
    '\s+', ' ', 'g')), '')
  FROM placed p;
$function$;

COMMENT ON FUNCTION public.wine_display_name(integer, text, text, text, text, text, text) IS
  'A wine''s title in the agreed format (ADR 0442): "<producer> <name>, '
  '<appellation> <vintage>". The place falls back to sub_region, region, then '
  'country, and steps up to the region when the name already says the '
  'appellation. Never a match key.';

REVOKE ALL ON FUNCTION public.wine_display_name(integer, text, text, text, text, text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.wine_display_name(integer, text, text, text, text, text, text)
  TO service_role;

CREATE OR REPLACE FUNCTION public.master_wine_library_set_search_vector()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public', 'extensions', 'pg_temp'
AS $function$
BEGIN
    IF TG_OP = 'INSERT' THEN
        -- A title given with the row is kept; without one it is built.
        IF nullif(btrim(NEW.display_name), '') IS NULL THEN
            NEW.display_name := public.wine_display_name(
                NEW.vintage, NEW.producer, NEW.name, NEW.appellation,
                NEW.sub_region, NEW.region, NEW.country);
        END IF;
    ELSIF nullif(btrim(NEW.display_name), '') IS NULL
       OR (NEW.display_name IS NOT DISTINCT FROM OLD.display_name
           AND public.wine_display_name(
                NEW.vintage, NEW.producer, NEW.name, NEW.appellation,
                NEW.sub_region, NEW.region, NEW.country)
               IS DISTINCT FROM
               public.wine_display_name(
                OLD.vintage, OLD.producer, OLD.name, OLD.appellation,
                OLD.sub_region, OLD.region, OLD.country)) THEN
        -- The facts now build a different title and no title came with them (or
        -- the title was cleared): build it again. Any other update leaves it
        -- alone, so a region tidied behind an appellation the title already
        -- prints does not take a reviewed title away.
        NEW.display_name := public.wine_display_name(
            NEW.vintage, NEW.producer, NEW.name, NEW.appellation,
            NEW.sub_region, NEW.region, NEW.country);
    END IF;

    NEW.search_vector :=
        to_tsvector('english',
            COALESCE(NEW.name, '') || ' ' ||
            COALESCE(NEW.producer, '') || ' ' ||
            -- Every level of place, so "Napa" still finds an Oakville wine
            -- once its region says California.
            COALESCE(NEW.appellation, '') || ' ' ||
            COALESCE(NEW.sub_region, '') || ' ' ||
            COALESCE(NEW.region, '') || ' ' ||
            COALESCE(NEW.grape_variety, '') || ' ' ||
            -- Carries the vintage, so "2016 Gravner" matches (20260817050000).
            COALESCE(NEW.display_name, '')
        );
    RETURN NEW;
END;
$function$;

COMMENT ON COLUMN public.master_wine_library.display_name IS
  'The wine''s title (ADR 0442). Built by wine_display_name() on insert and '
  'when its facts would build another; a title set on purpose is kept until then. NEVER '
  'a match key -- name/normalized_name still are.';
