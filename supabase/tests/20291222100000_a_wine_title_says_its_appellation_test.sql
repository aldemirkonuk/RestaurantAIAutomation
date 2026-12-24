-- ADR 0442: a wine's title is "<producer> <name>, <appellation> <vintage>", a
-- region change alone does not take the place out of it, and a title set on
-- purpose stays until a fact in it changes.
--
-- Self-asserting: `psql -v ON_ERROR_STOP=1 -f` stops at the first failure. It
-- must FAIL on a build without 20291222100000. One transaction, rolled back.

begin;

-- T1 the format, on the shapes the library holds.
do $$
declare
  r record;
  got text;
begin
  for r in select * from (values
    (2019, 'Aldo Conterno', 'Il Favot', 'Langhe Nebbiolo DOC', null, 'Piedmont', 'Italy', 'Aldo Conterno Il Favot, Langhe Nebbiolo 2019'),
    (2021, 'Post & Beam', 'Cabernet Sauvignon', 'Napa Valley AVA', null, 'California', 'United States', 'Post & Beam Cabernet Sauvignon, Napa Valley 2021'),
    -- no appellation: the finest place that is known
    (2021, 'Post & Beam', 'Cabernet Sauvignon', null, 'Napa Valley', 'California', 'United States', 'Post & Beam Cabernet Sauvignon, Napa Valley 2021'),
    (null, 'Post & Beam', 'Cabernet Sauvignon', '', '', 'California', 'United States', 'Post & Beam Cabernet Sauvignon, California'),
    -- the name is the appellation: step up to the region
    (2023, 'Alta Mora', 'Etna Bianco', 'Etna Bianco DOC', null, 'Sicily', 'Italy', 'Alta Mora Etna Bianco, Sicily 2023'),
    -- a Bordeaux estate is its own wine: said once
    (2015, 'Château Latour', 'Château Latour', 'Pauillac AOC', null, 'Bordeaux', 'France', 'Château Latour, Pauillac 2015'),
    -- names nobody has cleaned yet: the year, the country and the producer once each
    (2016, 'Gravner', '2016 Gravner Ribolla ITALY', null, null, 'Friuli-Venezia Giulia', 'Italy', 'Gravner Ribolla, Friuli-Venezia Giulia 2016'),
    -- the name says every place there is: no place is added
    (2020, 'Acme', 'Chablis', 'Chablis AOC', null, 'Chablis', 'France', 'Acme Chablis 2020'),
    -- 'Unknown' is not a place, a missing producer leaves no gap
    (null, null, 'House Red', null, null, 'Unknown', 'Unknown', 'House Red'),
    (2022, 'Acme', 'Hill', 'Wine', null, 'Rhône Valley', 'France', 'Acme Hill, Rhône Valley 2022'),
    -- a mark is dropped only as a whole word
    (2020, 'Acme', 'Tinto', 'Dominio DO', null, 'Rioja', 'Spain', 'Acme Tinto, Dominio 2020'),
    -- text that is not a place name is never printed; the next place down is
    (2017, 'Acme', 'Hill', 'Stags Leap District ([A-Z][a-zA-Z ]+) +', 'Napa Valley', 'California', 'United States', 'Acme Hill, California 2017'),
    (2022, 'Acme', 'Hill', 'blend; incorrectly classified as ''red'' and Unknown grape in the input data', null, 'Sonoma', 'United States', 'Acme Hill, Sonoma 2022'),
    (2023, 'Acme', 'Hill', 'St. Helena (older vines), Napa Valley', null, 'California', 'United States', 'Acme Hill, St. Helena, Napa Valley 2023'),
    -- raw scraper text and a guess or choice of places (all read on production)
    (2021, 'Acme', 'Hill', 'USA Appellation[: ]+([A-Z][a-zA-Z ]+)', null, 'California', 'United States', 'Acme Hill, California 2021'),
    (2021, 'Acme', 'Hill', 'Appellation ([A-Z][a-zA-Z ]+) +DO', null, 'Rioja', 'Spain', 'Acme Hill, Rioja 2021'),
    (2023, 'Acme', 'Hill', 'Arneis di Alba or Roero', null, 'Piedmont', 'Italy', 'Acme Hill, Piedmont 2023'),
    (2022, 'Acme', 'Hill', 'Vino da Tavola or IGT', null, 'Tuscany', 'Italy', 'Acme Hill, Tuscany 2022'),
    (2022, 'Acme', 'Hill', 'Unknown/Regional', null, 'Aegean Coast', 'Turkey', 'Acme Hill, Aegean Coast 2022'),
    (2015, 'Acme', 'Hill', 'Regional/PGI (Specifically the Güney/Denizli area)', null, 'Aegean', 'Turkey', 'Acme Hill, Aegean 2015'),
    (2020, 'Acme', 'Hill', 'Likely Central Coast AVA', null, 'California', 'United States', 'Acme Hill, California 2020'),
    -- the sub-region beside raw scraper text came from the same bad read
    (2010, 'Château Montrose', 'Château Montrose', 'Colli Orientali del Friuli ([A-Z][a-zA-Z ]+) +DOC', 'Treviso', 'Bordeaux', 'France', 'Château Montrose, Bordeaux 2010'),
    -- nor is one beside a note or table wine used
    (2022, 'Acme', 'Hill', 'Vino da Tavola or IGT', 'Val d''Orcia', 'Tuscany', 'Italy', 'Acme Hill, Tuscany 2022'),
    (2021, 'Acme', 'Hill', 'Vino da Tavola', 'Chianti Classico', 'Tuscany', 'Italy', 'Acme Hill, Tuscany 2021'),
    (2023, 'Acme', 'Hill', 'AVA Napa County / Sonoma County (The blend is from both counties)', 'Napa Valley', 'California', 'United States', 'Acme Hill, California 2023'),
    (2021, 'Acme', 'Hill', 'Napa Valley AVA (The blend uses fruit from multiple counties, ~60% Sonoma)', 'Napa Valley', 'California', 'United States', 'Acme Hill, California 2021'),
    -- one row per word, so that no word can be dropped unnoticed
    (2022, 'Acme', 'Hill', 'Napa Valley AVA (or Sonoma)', 'Napa Valley', 'California', 'United States', 'Acme Hill, California 2022'),
    (2022, 'Acme', 'Hill', 'Napa Valley AVA (a blend with Sonoma)', 'Napa Valley', 'California', 'United States', 'Acme Hill, California 2022'),
    (2022, 'Acme', 'Hill', 'Napa Valley AVA (both this and Sonoma)', 'Napa Valley', 'California', 'United States', 'Acme Hill, California 2022'),
    (2022, 'Acme', 'Hill', 'Napa Valley AVA (multiple counties and Sonoma)', 'Napa Valley', 'California', 'United States', 'Acme Hill, California 2022'),
    (2022, 'Acme', 'Hill', 'Napa Valley AVA (depending on Sonoma)', 'Napa Valley', 'California', 'United States', 'Acme Hill, California 2022'),
    (2022, 'Acme', 'Hill', 'Napa Valley AVA (likely Sonoma)', 'Napa Valley', 'California', 'United States', 'Acme Hill, California 2022'),
    (2022, 'Acme', 'Hill', 'Napa Valley possibly', 'Napa Valley', 'California', 'United States', 'Acme Hill, California 2022'),
    (2022, 'Acme', 'Hill', 'Napa Valley probably', 'Napa Valley', 'California', 'United States', 'Acme Hill, California 2022'),
    (2022, 'Acme', 'Hill', 'Napa Valley depending', 'Napa Valley', 'California', 'United States', 'Acme Hill, California 2022'),
    (2022, 'Acme', 'Hill', 'Napa Valley various', 'Napa Valley', 'California', 'United States', 'Acme Hill, California 2022'),
    (2022, 'Acme', 'Hill', 'Napa Valley appellation', 'Napa Valley', 'California', 'United States', 'Acme Hill, California 2022'),
    (2022, 'Acme', 'Hill', 'Vermouth', 'Napa Valley', 'California', 'United States', 'Acme Hill, California 2022'),
    (2022, 'Acme', 'Hill', 'None', 'Napa Valley', 'California', 'United States', 'Acme Hill, Napa Valley 2022'),
    (2022, 'Acme', 'Hill', 'Not specified', 'Napa Valley', 'California', 'United States', 'Acme Hill, Napa Valley 2022'),
    (2022, 'Acme', 'Hill', 'Table Wine', 'Napa Valley', 'California', 'United States', 'Acme Hill, California 2022'),
    (2022, 'Acme', 'Hill', 'AVA Napa Valley (Although sourcing includes Sonoma, the primary appellation often listed is Napa Valley)', 'Napa Valley', 'California', 'United States', 'Acme Hill, California 2022'),
    (2024, 'Acme', 'Hill', 'Napa Valley AVA (or California AVA, depending on the blend)', 'Napa Valley', 'California', 'United States', 'Acme Hill, California 2024'),
    -- a note that does not take the place back leaves it alone, and a sub-region
    -- stands in for an appellation nobody filled in
    (2021, 'Acme', 'Hill', 'Anderson Valley AVA (A cool, fog-influenced valley)', null, 'California', 'United States', 'Acme Hill, Anderson Valley 2021'),
    (2020, 'Acme', 'Hill', 'Unknown', 'Oakville', 'California', 'United States', 'Acme Hill, Oakville 2020'),
    (2019, 'Acme', 'Hill', 'an emerging quality subzone', null, 'Tikveš', 'North Macedonia', 'Acme Hill, Tikveš 2019'),
    (2023, 'Acme', 'Hill', 'Napa County / Sonoma County', null, 'California', 'United States', 'Acme Hill, California 2023'),
    (null, 'Acme', 'Hill', 'N/A', null, 'California', 'United States', 'Acme Hill, California'),
    -- real places those rules must not catch
    (2019, 'Acme', 'Hill', 'Bourgogne Côte d''Or AOC', null, 'Burgundy', 'France', 'Acme Hill, Bourgogne Côte d''Or 2019'),
    (2020, 'Acme', 'Hill', 'Vinho Regional Lisboa', null, 'Lisboa', 'Portugal', 'Acme Hill, Vinho Regional Lisboa 2020'),
    -- cutting the country off the name leaves no stray comma
    (2023, 'Acme', 'Riesling, Mosel, Germany', null, 'Mosel', 'Mosel', 'Germany', 'Acme Riesling, Mosel 2023'),
    (null, null, null, null, null, null, null, null)
  ) as v(vintage, producer, nm, app, sub, reg, country, want)
  loop
    got := public.wine_display_name(r.vintage, r.producer, r.nm, r.app, r.sub, r.reg, r.country);
    assert got is not distinct from r.want, format('T1 FAIL got %s, want %s', got, r.want);
  end loop;
end $$;

-- T2 the clean-up's own case, through the trigger.
do $$
declare
  wine constant uuid := '04420000-0000-4000-8000-000000000001';
  t text;
begin
  insert into public.master_wine_library
    (id, wine_id, name, producer, vintage, primary_type, country, region, appellation, sub_region, grape_variety)
  values (wine, 'T0442-1', 'Zq Juvenile Zinfandel', 'Zq Turley', 2021, 'red', 'United States',
          'Napa Valley', 'Oakville AVA', 'Napa Valley', 'Zinfandel');
  select display_name into t from public.master_wine_library where id = wine;
  assert t = 'Zq Turley Zq Juvenile Zinfandel, Oakville 2021', format('T2a FAIL insert built %s', t);

  update public.master_wine_library set region = 'California' where id = wine;
  select display_name into t from public.master_wine_library where id = wine;
  assert t = 'Zq Turley Zq Juvenile Zinfandel, Oakville 2021', format('T2b FAIL a region change gave %s', t);
  assert (select search_vector @@ websearch_to_tsquery('english', 'napa') from public.master_wine_library where id = wine),
    'T2c FAIL Napa no longer finds an Oakville wine whose region says California';

  -- a reviewed title written with the facts is the one that stays
  update public.master_wine_library
     set name = 'Zq Juvenile', display_name = 'Zq Turley Juvenile Zinfandel, Oakville 2021' where id = wine;
  select display_name into t from public.master_wine_library where id = wine;
  assert t = 'Zq Turley Juvenile Zinfandel, Oakville 2021', format('T2d FAIL a reviewed title became %s', t);

  -- an update that touches none of its facts leaves it alone
  update public.master_wine_library set price_reference = 40 where id = wine;
  select display_name into t from public.master_wine_library where id = wine;
  assert t = 'Zq Turley Juvenile Zinfandel, Oakville 2021', format('T2e FAIL a price change gave %s', t);

  -- nor does a change to a place the title does not print
  update public.master_wine_library set region = 'North Coast', country = 'USA' where id = wine;
  select display_name into t from public.master_wine_library where id = wine;
  assert t = 'Zq Turley Juvenile Zinfandel, Oakville 2021', format('T2h FAIL a region behind the appellation gave %s', t);

  -- a changed fact with no new title builds it again; so does clearing it
  update public.master_wine_library set vintage = 2022 where id = wine;
  select display_name into t from public.master_wine_library where id = wine;
  assert t = 'Zq Turley Zq Juvenile, Oakville 2022', format('T2f FAIL a new vintage gave %s', t);
  update public.master_wine_library set display_name = 'x' where id = wine;
  update public.master_wine_library set display_name = null where id = wine;
  select display_name into t from public.master_wine_library where id = wine;
  assert t = 'Zq Turley Zq Juvenile, Oakville 2022', format('T2g FAIL a cleared title gave %s', t);
end $$;

-- T3 the function stays closed to the browser's roles.
do $$
begin
  assert not has_function_privilege('anon', 'public.wine_display_name(integer,text,text,text,text,text,text)', 'execute')
     and not has_function_privilege('authenticated', 'public.wine_display_name(integer,text,text,text,text,text,text)', 'execute'),
    'T3 FAIL anon or authenticated can execute wine_display_name';
  assert not has_function_privilege('anon', 'public.wine_title_place(text)', 'execute')
     and not has_function_privilege('authenticated', 'public.wine_title_place(text)', 'execute'),
    'T3 FAIL anon or authenticated can execute wine_title_place';
end $$;

rollback;

select 'a_wine_title_says_its_appellation_test passed';
