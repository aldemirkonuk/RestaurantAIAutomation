-- ADR 0442, part two: rebuild_wine_titles() replaces the titles the old region
-- rule built, says the grape the label said, logs the old title, and leaves a
-- title set on purpose alone.
--
-- Self-asserting; must FAIL on a build without 20291222100100. One transaction,
-- rolled back.

begin;

insert into public.master_wine_library
  (id, wine_id, name, producer, vintage, primary_type, country, region, appellation, grape_variety, display_name)
values
  -- as the 2026-12-23 write left them: facts right, title from the region
  ('04420000-0000-4000-8000-000000000011', 'T0442-11', 'Zq Estate', 'Zq Rochioli', 2020, 'red', 'United States', 'California', 'Russian River Valley AVA', 'Pinot Noir', '2020 Zq Rochioli Zq Estate California'),
  ('04420000-0000-4000-8000-000000000012', 'T0442-12', 'Zq Juvenile', 'Zq Turley', 2021, 'red', 'United States', 'California', null, 'Zinfandel', '2021 Zq Turley Zq Juvenile California'),
  -- the label never said the grape, so neither does the title
  ('04420000-0000-4000-8000-000000000013', 'T0442-13', 'Zq Les Clos', 'Zq Dauvissat', 2020, 'white', 'France', 'Burgundy', 'Chablis Grand Cru AOC', 'Chardonnay', '2020 Zq Dauvissat Zq Les Clos Burgundy'),
  -- the label named two grapes, so naming one of them would be false
  ('04420000-0000-4000-8000-000000000015', 'T0442-15', 'Zq Musar', 'Zq Musar', 2010, 'white', 'Lebanon', 'Bekaa Valley', null, 'Obaideh, Merwah', '2010 Zq Musar Bekaa Valley'),
  -- a blend of three whose label named one: naming it would be false
  ('04420000-0000-4000-8000-000000000016', 'T0442-16', 'Zq Reserve', 'Zq Blender', 2020, 'red', 'United States', 'California', null, 'Merlot, Malbec, Syrah', '2020 Zq Blender Zq Reserve California'),
  -- a stray comma is not a second grape
  ('04420000-0000-4000-8000-000000000017', 'T0442-17', 'Zq Ridge', 'Zq Turley', 2020, 'red', 'United States', 'California', null, 'Zinfandel, ', '2020 Zq Turley Zq Ridge California'),
  -- only the review's own log says what the label said
  ('04420000-0000-4000-8000-000000000018', 'T0442-18', 'Zq Creek', 'Zq Turley', 2020, 'red', 'United States', 'California', null, 'Zinfandel', '2020 Zq Turley Zq Creek California'),
  -- a title set on purpose
  ('04420000-0000-4000-8000-000000000014', 'T0442-14', 'Zq Hill', 'Zq Acme', 2020, 'red', 'United States', 'California', 'Napa Valley AVA', 'Merlot', 'The house''s own words');
-- not wine, or deleted: not this function's to change
-- (a trigger works out beverage_kind from primary_type and the menu's section)
insert into public.master_wine_library
  (id, wine_id, name, producer, vintage, primary_type, country, region, appellation, display_name, data_enrichment, deleted_at)
values
  ('04420000-0000-4000-8000-000000000021', 'T0442-21', 'Zq Lager', 'Zq Brewer', 2020, 'unknown', 'United States', 'California', 'Napa Valley AVA', '2020 Zq Brewer Zq Lager California', '{"menu_category": "Beer"}', null),
  ('04420000-0000-4000-8000-000000000022', 'T0442-22', 'Zq Gone', 'Zq Acme', 2020, 'red', 'United States', 'California', 'Napa Valley AVA', '2020 Zq Acme Zq Gone California', null, now());
-- replaced by another wine: not this function's to change
insert into public.master_wine_library
  (id, wine_id, name, producer, vintage, primary_type, country, region, appellation, display_name, superseded_by)
values
  ('04420000-0000-4000-8000-000000000023', 'T0442-23', 'Zq Old', 'Zq Acme', 2020, 'red', 'United States', 'California', 'Napa Valley AVA', '2020 Zq Acme Zq Old California', '04420000-0000-4000-8000-000000000011');
insert into public.wine_repair_log (wine_id, field_changes, repaired_by) values
  ('04420000-0000-4000-8000-000000000015', '{"name": {"old": "Obaideh/Merwah", "new": "Zq Musar"}}', 'wine-library-review-2026-12-22'),
  ('04420000-0000-4000-8000-000000000016', '{"name": {"old": "Zq Reserve Merlot", "new": "Zq Reserve"}}', 'wine-library-review-2026-12-22'),
  ('04420000-0000-4000-8000-000000000017', '{"name": {"old": "Zq Ridge Zinfandel", "new": "Zq Ridge"}}', 'wine-library-review-2026-12-22'),
  ('04420000-0000-4000-8000-000000000018', '{"name": {"old": "Zq Creek Zinfandel", "new": "Zq Creek"}}', 'zq-some-other-write'),
  ('04420000-0000-4000-8000-000000000012', '{"name": {"old": "Zq Juvenile Zinfandel", "new": "Zq Juvenile"}}', 'wine-library-review-2026-12-22'),
  ('04420000-0000-4000-8000-000000000013', '{"name": {"old": "2020 Zq Les Clos", "new": "Zq Les Clos"}}', 'wine-library-review-2026-12-22');

do $$
declare
  r record;
  got text;
  facts text;
  again integer;
begin
  assert (select beverage_kind from public.master_wine_library where wine_id = 'T0442-21') = 'beer',
    'T0 FAIL the lager is not a beer, so T2 proves nothing about it';

  select string_agg(concat_ws('|', wine_id, name, producer, vintage, region, appellation, grape_variety), ';' order by wine_id)
    into facts from public.master_wine_library where wine_id like 'T0442-1_';

  assert public.rebuild_wine_titles('zq-test') >= 3, 'T1 FAIL fewer than three titles rebuilt';

  for r in select * from (values
    ('T0442-11', 'Zq Rochioli Zq Estate, Russian River Valley 2020'),
    ('T0442-12', 'Zq Turley Zq Juvenile Zinfandel, California 2021'),
    ('T0442-13', 'Zq Dauvissat Zq Les Clos, Chablis Grand Cru 2020'),
    ('T0442-15', 'Zq Musar, Bekaa Valley 2010'),
    ('T0442-16', 'Zq Blender Zq Reserve, California 2020'),
    ('T0442-17', 'Zq Turley Zq Ridge Zinfandel, California 2020'),
    ('T0442-18', 'Zq Turley Zq Creek, California 2020'),
    ('T0442-23', '2020 Zq Acme Zq Old California'),
    ('T0442-21', '2020 Zq Brewer Zq Lager California'),
    ('T0442-22', '2020 Zq Acme Zq Gone California'),
    ('T0442-14', 'The house''s own words')) as v(wine, want)
  loop
    select display_name into got from public.master_wine_library where wine_id = r.wine;
    assert got = r.want, format('T2 FAIL %s is %s, want %s', r.wine, got, r.want);
  end loop;

  assert facts = (select string_agg(concat_ws('|', wine_id, name, producer, vintage, region, appellation, grape_variety), ';' order by wine_id)
                    from public.master_wine_library where wine_id like 'T0442-1_'),
    'T3 FAIL a fact other than the title changed';

  assert (select field_changes #>> '{display_name,old}' from public.wine_repair_log
           where repaired_by = 'zq-test' and wine_id = '04420000-0000-4000-8000-000000000011')
         = '2020 Zq Rochioli Zq Estate California', 'T4 FAIL the old title is not in the log';

  again := public.rebuild_wine_titles('zq-test');
  assert again = 0, format('T5 FAIL a second run rebuilt %s', again);

  assert not has_function_privilege('anon', 'public.rebuild_wine_titles(text)', 'execute')
     and not has_function_privilege('authenticated', 'public.rebuild_wine_titles(text)', 'execute'),
    'T6 FAIL anon or authenticated can execute rebuild_wine_titles';
end $$;

rollback;

select 'wine_titles_built_from_the_region_are_rebuilt_test passed';
