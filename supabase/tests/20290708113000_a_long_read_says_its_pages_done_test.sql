-- r113 menu-g6: restaurant_menus.read_progress takes whole pages, done within the count, or NULL.
-- Self-asserting; FAILS without the migration (no read_progress column). One transaction, rolled back.

begin;

insert into public.restaurants (id, name, slug) values
  ('e1130000-0000-4000-8000-000000000001', 'Read progress house', 'read-progress-house-test');
insert into public.restaurant_menus (id, restaurant_id, name, status, read_state) values
  ('e1130000-0000-4000-8000-0000000000a1', 'e1130000-0000-4000-8000-000000000001', 'Long list', 'draft', 'reading');

do $$
declare
  bad jsonb;
begin
  update public.restaurant_menus set read_progress = '{"pagesDone": 0, "pagesTotal": 40}' where id = 'e1130000-0000-4000-8000-0000000000a1';
  update public.restaurant_menus set read_progress = '{"pagesDone": 12, "pagesTotal": 40}' where id = 'e1130000-0000-4000-8000-0000000000a1';
  update public.restaurant_menus set read_progress = '{"pagesDone": 40, "pagesTotal": 40}' where id = 'e1130000-0000-4000-8000-0000000000a1';
  update public.restaurant_menus set read_progress = null where id = 'e1130000-0000-4000-8000-0000000000a1';
  raise notice 'PASS whole pages within the count, and NULL, are kept';

  foreach bad in array array[
    '{"pagesDone": 41, "pagesTotal": 40}'::jsonb,
    '{"pagesDone": -1, "pagesTotal": 40}'::jsonb,
    '{"pagesDone": 1.5, "pagesTotal": 40}'::jsonb,
    '{"pagesDone": 0, "pagesTotal": 0}'::jsonb,
    '{"pagesDone": "3", "pagesTotal": 40}'::jsonb,
    '{"pagesTotal": 40}'::jsonb,
    '{"pagesDone": 1, "pagesTotal": 99999999999999999999}'::jsonb,
    '[3, 40]'::jsonb
  ] loop
    begin
      update public.restaurant_menus set read_progress = bad where id = 'e1130000-0000-4000-8000-0000000000a1';
      raise exception 'FAIL read_progress % was kept', bad;
    exception when check_violation then
      null;
    end;
  end loop;
  raise notice 'PASS more done than the count, negative, fractional, zero count, text, missing, out-of-range and array are refused';
end $$;

rollback;
