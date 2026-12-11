-- public.procurement_line_parts + set_procurement_line_parts, migration
-- a_mixed_case_line_splits_into_its_goods (r111 invoices-r111-g5).
--
-- Self-asserting; run with `psql -v ON_ERROR_STOP=1 -f` on a database built
-- from supabase/migrations. CI runs no supabase/tests file (claim
-- SUPABASE-TESTS-RUN-IN-CI). Synthetic fixtures, one transaction, rolled back.
-- House 1 holds a "Mixed case x1 180.00" line over 6 Malbec + 6 Chardonnay.

begin;
do $$ begin
  if current_setting('plpgsql.check_asserts') <> 'on' then raise exception 'plpgsql.check_asserts is off'; end if;
end $$;

insert into public.restaurants (id, name, slug) values
  ('b5110000-0000-4000-8000-000000000001', 'MX house', 'mx-house-g5'),
  ('b5110000-0000-4000-8000-000000000002', 'MX other house', 'mx-other-house-g5');
insert into public.providers (id, name, primary_contact, restaurant_id) values
  ('b5110000-0000-4000-8000-0000000000b1', 'Mx Vendor', '{}'::jsonb, 'b5110000-0000-4000-8000-000000000001'),
  ('b5110000-0000-4000-8000-0000000000b2', 'Mx Other Vendor', '{}'::jsonb, 'b5110000-0000-4000-8000-000000000002');
insert into public.restaurant_inventory (id, restaurant_id, kind, uom, display_name, identity_provenance) values
  ('b5110000-0000-4000-8000-0000000000c1', 'b5110000-0000-4000-8000-000000000001', 'wine', 'bottle', 'Mx Malbec', 'house_declared'),
  ('b5110000-0000-4000-8000-0000000000c2', 'b5110000-0000-4000-8000-000000000001', 'wine', 'bottle', 'Mx Chardonnay', 'house_declared'),
  ('b5110000-0000-4000-8000-0000000000c3', 'b5110000-0000-4000-8000-000000000002', 'wine', 'bottle', 'Mx Other Shelf', 'house_declared');
insert into public.procurement_orders
  (id, order_number, restaurant_id, inventory_id, provider_id, quantity, bottles_total, final_price, total_cost, status, requested_at) values
  ('b5110000-0000-4000-8000-000000000101', 'MX-1', 'b5110000-0000-4000-8000-000000000001', 'b5110000-0000-4000-8000-0000000000c1', 'b5110000-0000-4000-8000-0000000000b1', 12, 12, 15, 180, 'COMPLETED', '2026-07-30 09:00+00'),
  ('b5110000-0000-4000-8000-000000000102', 'MX-2', 'b5110000-0000-4000-8000-000000000002', 'b5110000-0000-4000-8000-0000000000c3', 'b5110000-0000-4000-8000-0000000000b2', 6, 6, 15, 90, 'COMPLETED', '2026-07-30 09:00+00');
insert into public.procurement_order_items (id, order_id, restaurant_id, wine_name, quantity, final_unit_price) values
  ('b5110000-0000-4000-8000-000000000201', 'b5110000-0000-4000-8000-000000000101', 'b5110000-0000-4000-8000-000000000001', 'Mx Malbec', 6, 15),
  ('b5110000-0000-4000-8000-000000000202', 'b5110000-0000-4000-8000-000000000101', 'b5110000-0000-4000-8000-000000000001', 'Mx Chardonnay', 6, 15),
  ('b5110000-0000-4000-8000-000000000203', 'b5110000-0000-4000-8000-000000000102', 'b5110000-0000-4000-8000-000000000002', 'Mx Other', 6, 15);
insert into public.procurement_documents (id, restaurant_id, provider_id, doc_type, source_channel, status, direction, doc_date) values
  ('b5110000-0000-4000-8000-0000000000d1', 'b5110000-0000-4000-8000-000000000001', 'b5110000-0000-4000-8000-0000000000b1', 'invoice', 'manual', 'needs_review', 'issued_by_vendor', '2026-08-04'),
  ('b5110000-0000-4000-8000-0000000000d2', 'b5110000-0000-4000-8000-000000000001', 'b5110000-0000-4000-8000-0000000000b1', 'invoice', 'manual', 'verified', 'issued_by_vendor', '2026-08-04');
insert into public.procurement_document_lines
  (document_id, restaurant_id, line_no, description, qty, uom, pack_size, qty_bottles, free_goods_qty, unit_price, line_total) values
  ('b5110000-0000-4000-8000-0000000000d1', 'b5110000-0000-4000-8000-000000000001', 1, 'Mixed case', 1, 'case', 12, 12, 0, 180, 180),
  ('b5110000-0000-4000-8000-0000000000d2', 'b5110000-0000-4000-8000-000000000001', 1, 'Mixed case', 1, 'case', 12, 12, 0, 180, 180);

-- A split of line 1, house first, as the function is declared.
create function pg_temp.set(p_house text, p_doc text, p_parts jsonb) returns integer language sql as $$
  select public.set_procurement_line_parts(('b5110000-0000-4000-8000-00000000000' || p_house)::uuid,
    ('b5110000-0000-4000-8000-0000000000' || p_doc)::uuid, 1, p_parts)
$$;
create function pg_temp.refused(p_house text, p_doc text, p_parts jsonb) returns text language plpgsql as $$
begin
  perform pg_temp.set(p_house, p_doc, p_parts);
  return 'accepted';
exception when others then
  return sqlstate || ' ' || sqlerrm;
end $$;

-- T1: the worked case writes, each part on its own order line, 90.00 each.
do $$
declare n int; s numeric; b bigint;
begin
  n := pg_temp.set('1', 'd1', '[
    {"part_no":1,"inventory_id":"b5110000-0000-4000-8000-0000000000c1","order_line_id":"b5110000-0000-4000-8000-000000000201","qty_bottles":6,"amount":"90.00","amount_source":"shared"},
    {"part_no":2,"inventory_id":"b5110000-0000-4000-8000-0000000000c2","order_line_id":"b5110000-0000-4000-8000-000000000202","qty_bottles":6,"amount":"90.00","amount_source":"shared"}]');
  assert n = 2, 'T1 two parts written';
  select sum(amount), sum(qty_bottles) into s, b from public.procurement_line_parts
   where document_id = 'b5110000-0000-4000-8000-0000000000d1';
  assert s = 180.00 and b = 12, 'T1 parts add back to the line';
  assert (select amount / qty_bottles from public.procurement_line_parts
           where document_id = 'b5110000-0000-4000-8000-0000000000d1' and part_no = 1) = 15, 'T1 15.00 a bottle';
end $$;

-- T2: another house's order line, or good, is refused by its key (the API's 404).
do $$
declare r text;
begin
  r := pg_temp.refused('1', 'd1', '[
    {"part_no":1,"order_line_id":"b5110000-0000-4000-8000-000000000203","qty_bottles":6,"amount":"90.00","amount_source":"shared"},
    {"part_no":2,"inventory_id":"b5110000-0000-4000-8000-0000000000c2","qty_bottles":6,"amount":"90.00","amount_source":"shared"}]');
  assert r like '23503 %procurement_line_parts_order_line_house_fkey%', 'T2 other house order line: ' || r;
  r := pg_temp.refused('1', 'd1', '[
    {"part_no":1,"inventory_id":"b5110000-0000-4000-8000-0000000000c3","qty_bottles":6,"amount":"90.00","amount_source":"shared"},
    {"part_no":2,"inventory_id":"b5110000-0000-4000-8000-0000000000c2","qty_bottles":6,"amount":"90.00","amount_source":"shared"}]');
  assert r like '23503 %procurement_line_parts_inventory_house_fkey%', 'T2 other house good: ' || r;
  -- The refused write left the earlier split whole (the function is one statement).
  assert (select count(*) from public.procurement_line_parts where document_id = 'b5110000-0000-4000-8000-0000000000d1') = 2, 'T2 split kept';
  -- The other house cannot reach this house's line at all.
  r := pg_temp.refused('2', 'd1', '[]');
  assert r like 'P0002 LINE_NOT_FOUND%', 'T2 other house line: ' || r;
end $$;

-- T3: the sums are held by the database too.
do $$
declare r text;
begin
  r := pg_temp.refused('1', 'd1', '[
    {"part_no":1,"inventory_id":"b5110000-0000-4000-8000-0000000000c1","qty_bottles":6,"amount":"90.00","amount_source":"shared"},
    {"part_no":2,"inventory_id":"b5110000-0000-4000-8000-0000000000c2","qty_bottles":5,"amount":"90.00","amount_source":"shared"}]');
  assert r like '23514 The parts hold 11 bottles%', 'T3 bottles: ' || r;
  r := pg_temp.refused('1', 'd1', '[
    {"part_no":1,"inventory_id":"b5110000-0000-4000-8000-0000000000c1","qty_bottles":6,"amount":"90.00","amount_source":"printed"},
    {"part_no":2,"inventory_id":"b5110000-0000-4000-8000-0000000000c2","qty_bottles":6,"amount":"89.99","amount_source":"printed"}]');
  assert r like '23514 The parts'' amounts add up to 179.99%', 'T3 amounts: ' || r;
  r := pg_temp.refused('1', 'd1', '[
    {"part_no":1,"inventory_id":"b5110000-0000-4000-8000-0000000000c1","qty_bottles":12,"amount":"180.00","amount_source":"shared"}]');
  assert r like '23514 A split needs at least two goods%', 'T3 one part: ' || r;
  r := pg_temp.refused('1', 'd1', '[
    {"part_no":1,"order_line_id":"b5110000-0000-4000-8000-000000000201","qty_bottles":6,"amount":"90.00","amount_source":"shared"},
    {"part_no":2,"order_line_id":"b5110000-0000-4000-8000-000000000201","qty_bottles":6,"amount":"90.00","amount_source":"shared"}]');
  assert r like '23505 %one_part_per_order_line%', 'T3 one order line twice: ' || r;
end $$;

-- T4: a checked paper is not split; an empty array clears a split.
do $$
declare r text;
begin
  r := pg_temp.refused('1', 'd2', '[]');
  assert r like '55000 DOCUMENT_CLOSED:verified%', 'T4 verified: ' || r;
  assert pg_temp.set('1', 'd1', '[]') = 0, 'T4 clear';
  assert (select count(*) from public.procurement_line_parts where document_id = 'b5110000-0000-4000-8000-0000000000d1') = 0, 'T4 cleared';
end $$;

-- T5: a line whose total changes loses its split; a description edit keeps it.
do $$
begin
  perform pg_temp.set('1', 'd1', '[
    {"part_no":1,"inventory_id":"b5110000-0000-4000-8000-0000000000c1","qty_bottles":7,"amount":"105.00","amount_source":"shared"},
    {"part_no":2,"inventory_id":"b5110000-0000-4000-8000-0000000000c2","qty_bottles":5,"amount":"75.00","amount_source":"shared"}]');
  update public.procurement_document_lines set description = 'Mixed case (6+6)'
   where document_id = 'b5110000-0000-4000-8000-0000000000d1';
  assert (select count(*) from public.procurement_line_parts where document_id = 'b5110000-0000-4000-8000-0000000000d1') = 2, 'T5 kept';
  update public.procurement_document_lines set line_total = 181
   where document_id = 'b5110000-0000-4000-8000-0000000000d1';
  assert (select count(*) from public.procurement_line_parts where document_id = 'b5110000-0000-4000-8000-0000000000d1') = 0, 'T5 cleared';
  raise notice 'line parts T1-T5 passed';
end $$;

rollback;
