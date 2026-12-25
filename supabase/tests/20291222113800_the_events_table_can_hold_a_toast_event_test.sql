-- SQL tests for 20291222113800_the_events_table_can_hold_a_toast_event.sql:
-- every row toast.service.ts writes to public.events is accepted, once per key.
--
-- Self-asserting; run with `psql -v ON_ERROR_STOP=1 -f` on a database built
-- from supabase/migrations. Synthetic fixtures, rolled back.
begin;

insert into public.restaurants (id, name, slug) values
  ('b1200000-0000-4000-8000-000000000001', 'SYNTHETIC Toast Events', 'synthetic-toast-events');

-- T1: each event type the handler sends is stored.
do $$
declare t text; n int;
begin
  foreach t in array array[
    'pos_order_created', 'pos_order_updated', 'pos_order_closed', 'pos_order_paid', 'pos_order_voided',
    'pos_stock_updated', 'pos_stock_out', 'pos_stock_low',
    'menu_updated', 'menuItem_updated', 'menuItem_created', 'menuItem_deleted'] loop
    execute format('insert into public.events (restaurant_id, event_type, source_page, payload, schema_version, idempotency_key, trace_id)
                    values (%L, %L, ''toast_webhook'', ''{}'', 1, %L, ''e'')',
                   'b1200000-0000-4000-8000-000000000001', t, 'toast_' || t);
  end loop;
  select count(*) into n from public.events
   where restaurant_id = 'b1200000-0000-4000-8000-000000000001' and source_page = 'toast_webhook';
  if n <> 12 then raise exception 'T1: % of 12 Toast events stored', n; end if;
end $$;

-- T2: the same event sent again is the duplicate the handler looks for.
do $$ begin
  insert into public.events (restaurant_id, event_type, source_page, payload, idempotency_key)
  values ('b1200000-0000-4000-8000-000000000001', 'pos_order_paid', 'toast_webhook', '{}', 'toast_pos_order_paid');
  raise exception 'T2: one Toast event was stored twice';
exception when unique_violation then null;
end $$;

rollback;
