-- ADR 0434: a wine's display name shows its appellation, but only when the
-- appellation reads like a place. Migration 20291223120000.
--
-- Pins the strings the PR #3365 audit found in production: raw scraper
-- regex, hedged notes and bare class words must fall back to region; real
-- appellations (Côte d'Or included) must show without their class word.
-- Self-asserting: each failure raises. Writes nothing.

do $$
declare
  c record;
  got text;
begin
  for c in
    select * from (values
      ('Napa Valley ([A-Z][a-zA-Z ]+) +AVA',                          'California', '2019 X Red California'),
      ('USA Appellation[: ]+([A-Z][a-zA-Z ]+)',                       'California', '2019 X Red California'),
      ('Likely Central Coast AVA',                                    'California', '2019 X Red California'),
      ('Napa Valley AVA (or California AVA, depending on the blend)', 'California', '2019 X Red California'),
      ('Cremant de Limoux or Languedoc AOC',                          'Languedoc',  '2019 X Red Languedoc'),
      ('Unknown (Likely a regional appellation/IGT equivalent)',      'Aegean',     '2019 X Red Aegean'),
      ('Regional/PGI (Specifically the Güney/Denizli area)',          'Aegean',     '2019 X Red Aegean'),
      ('(Napa Valley)',                                               'California', '2019 X Red California'),
      ('AVA',                                                         'California', '2019 X Red California'),
      ('Unknown AVA',                                                 'California', '2019 X Red California'),
      ('Napa Valley AVA',                                             'California', '2019 X Red Napa Valley'),
      ('Napa Valley (Oakville) AVA',                                  'California', '2019 X Red Napa Valley'),
      ('Côte d''Or AOC',                                              'Burgundy',   '2019 X Red Côte d''Or'),
      ('Pauillac AOC',                                                'Bordeaux',   '2019 X Red Pauillac'),
      (null,                                                          'California', '2019 X Red California')
    ) as t(app, region, want)
  loop
    got := public.wine_display_name(2019, 'X', 'Red', c.region, 'USA', c.app);
    assert got = c.want,
      format('appellation %L: want %L, got %L', c.app, c.want, got);
  end loop;

  -- The place is printed once when the name already says it.
  got := public.wine_display_name(2016, 'Travaglini', 'Travaglini Gattinara', 'Piedmont', 'Italy', 'Gattinara DOCG');
  assert got = '2016 Travaglini Gattinara', format('Gattinara once: got %L', got);

  -- The five-argument call still resolves (old callers).
  got := public.wine_display_name(2019, 'X', 'Red', 'California', 'USA');
  assert got = '2019 X Red California', format('5-arg call: got %L', got);
end $$;
