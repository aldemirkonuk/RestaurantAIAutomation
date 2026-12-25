-- Every column that can name a good is known to take_back_goods_import.
--
-- goods_reference_columns() finds foreign keys to restaurant_inventory, and
-- uuid / text columns named for a good. A column that holds a good's id with
-- neither a key nor such a name would let a used good be deleted. So every
-- other id-shaped column (uuid or uuid[] with no foreign key, or text ending
-- in _id / _ids) must be on one of the two lists below, put there by a person
-- who looked at what writes it.
--
-- WHEN THIS FAILS ON YOUR COLUMN
--   It holds restaurant_inventory.id: give it a foreign key, or call it
--     inventory_id (or <something>_inventory_id). Nothing else to do: a row
--     there keeps the good. If only the system writes it, give it another
--     meaning in goods_reference_columns().
--   It holds anything else: add it below, as table.column unless the name can
--     only ever mean one thing.
-- Not seen: ids inside json bodies.
--
-- Run by .github/workflows/schema-parity.yml on a database built from every
-- migration. One transaction, rolled back.

begin;

create function pg_temp.unreviewed() returns setof text language sql as $$
  select c.relname || '.' || a.attname
    from pg_attribute a
    join pg_class c on c.oid = a.attrelid
   where c.relnamespace = 'public'::regnamespace
     and c.relkind in ('r', 'p') and not c.relispartition
     and a.attnum > 0 and not a.attisdropped
     and (a.atttypid in ('uuid'::regtype, 'uuid[]'::regtype)
          or (a.atttypid in ('text'::regtype, 'varchar'::regtype, 'bpchar'::regtype,
                             'text[]'::regtype, 'varchar[]'::regtype) and a.attname ~ '_ids?$'))
     -- a foreign key says what the column holds
     and not exists (select 1 from pg_constraint k where k.contype = 'f' and k.conrelid = c.oid and a.attnum = any(k.conkey))
     -- the row's own uuid
     and not exists (select 1 from pg_index i where i.indrelid = c.oid and i.indisprimary
                       and i.indnatts = 1 and i.indkey[0] = a.attnum and a.atttypid = 'uuid'::regtype)
     and not exists (select 1 from public.goods_reference_columns() g where g.tbl = c.relname and g.col = a.attname)
     -- who did it
     and not (a.atttypid = 'uuid'::regtype and a.attname ~ '_by$')
     -- names that can only mean one thing, none of them a good
     and a.attname <> all (array[
       'actor_id', 'actor_user_id', 'assigned_to', 'author', 'linked_user_id', 'manager_id', 'member_id',
       'recipient_id', 'user_id', 'invited_via', 'provider_user_id', 'oauth_id', 'restaurant_id',
       'conversation_id', 'detected_from_conversation_id', 'source_conversation_id', 'thread_id',
       'gmail_message_id', 'gmail_thread_id', 'message_id', 'provider_message_id', 'last_history_id',
       'provider_id', 'linked_provider_id', 'promoted_provider_id', 'license_id', 'vendor_catalogue_id',
       'order_id', 'source_order_id', 'cost_source_order_id', 'cost_source_lot_id', 'consumption_id',
       'location_id', 'from_location_id', 'to_location_id', 'submission_id', 'invite_id', 'recurrence_rule_id',
       'session_id', 'scan_session_id', 'request_id', 'browser_request_id', 'correlation_id',
       'undo_correlation_id', 'trace_id', 'event_id', 'linked_event_ids', 'last_processed_id', 'proposal_id',
       'run_id', 'batch_id', 'scrape_job_id', 'ab_experiment_id', 'archetype_id', 'skill_id', 'version_id',
       'reading_id', 'reading_token', 'edit_token', 'token', 'chosen_seal_id', 'seal_id', 'erasure_receipt_id',
       'credential_id', 'rp_id', 'integration_id', 'drive_file_id', 'drive_folder_id', 'watch_resource_id',
       'google_place_id', 'station_id', 'provider_customer_id', 'tax_id', 'master_wine_id',
       -- the till's own ids, not ours
       'pos_check_id', 'pos_item_id', 'pos_order_id', 'pos_transaction_id', 'external_check_id',
       'external_item_id', 'server_id', 'server_external_id', 'till_server_id',
       'toast_menu_item_id', 'square_item_id', 'clover_item_id'])
     -- names that could mean a good somewhere else, read one by one
     and c.relname || '.' || a.attname <> all (array[
       -- the library's wine, not the house's good
       'master_wine_library.wine_id', 'evidence_citations.wine_id', 'inventory_transactions.wine_id',
       'promotion_audit.wine_id', 'research_run_stats.wine_id', 'wine_merge_log.loser_id',
       -- a dish; a till row; a provider's own code; the document behind a movement
       'taste_profiles.dish_id', 'pos_row_redate_undo.row_id', 'sku_mappings.source_id',
       'cost_adjustments.source_row_id', 'inventory_transactions.reference_id', 'arrival_folios.scope_id',
       -- logs and notices: what was said about a good, not a use of it
       'event_store.aggregate_id', 'system_audit_log.entity_id', 'agent_activity_logs.related_entity_id',
       'notifications.related_entity_id', 'security_events.subject_id', 'mcp_seal_challenges.subject_id',
       'neural_footprint_event.subject_id', 'tmp_dropped_column_defaults_20260903.entity_id',
       'tmp_dropped_report_clocks_20260904.entity_id',
       -- a signed-in session's one-time token ids
       'auth_refresh_families.current_jti', 'auth_refresh_families.previous_jti',
       -- what a take-back itself records
       'goods_imports.removed_goods'])
   order by 1
$$;

do $$
declare
  found_ text;
  n int;
begin
  -- G1: nothing is unreviewed.
  select string_agg(u, ', ') into found_ from pg_temp.unreviewed() u;
  if found_ is not null then
    raise exception 'G1: could these hold a good''s id? %', found_
      using hint = 'Read the top of supabase/tests/every_column_that_names_a_good_test.sql.';
  end if;

  -- G2: the check can fail. A uuid and a text column nobody looked at.
  create table public.r115_new_table (id uuid primary key, shelf_thing uuid, shelf_thing_id text, note text);
  select string_agg(u, ', ') into found_ from pg_temp.unreviewed() u;
  if found_ is distinct from 'r115_new_table.shelf_thing, r115_new_table.shelf_thing_id' then
    raise exception 'G2: the check did not name the two new columns, it said: %', found_;
  end if;

  -- G3: a column named for a good, or keyed to one, is picked up as a use
  -- with nothing else to do.
  alter table public.r115_new_table drop column shelf_thing, drop column shelf_thing_id,
    add column given_inventory_id uuid, add column goods uuid references public.restaurant_inventory(id),
    add column house_item_ids text[];
  select count(*) into n from public.goods_reference_columns() where tbl = 'r115_new_table' and means = 'use';
  if n <> 3 or exists (select 1 from pg_temp.unreviewed()) then
    raise exception 'G3: expected 3 uses in the new table, got %', n;
  end if;

  -- G4: the ones a rewrite of the rule must not lose.
  select string_agg(w, ', ') into found_
    from unnest(array['menu_items.inventory_item_id:use', 'wine_location_mappings.wine_id:use',
                      'beverage_identity_candidates.subject_id:use', 'stock_counts.inventory_id:use',
                      'inventory_events.inventory_id:use', 'recipe_lines.inventory_id:use',
                      'procurement_order_items.inventory_id:use', 'sales_events.inventory_id:use',
                      'pos_item_mappings.inventory_id:use', 'inventory_alert_state.inventory_id:note',
                      'pos_catalog_match_proposals.candidate_inventory_id:guess',
                      'menu_price_versions.inventory_id:price']) w
   where w not in (select tbl || '.' || col || ':' || means from public.goods_reference_columns());
  if found_ is not null then raise exception 'G4: not known, or with another meaning: %', found_; end if;
  -- and nothing else was excused from being a use.
  select count(*) into n from public.goods_reference_columns() where means <> 'use';
  if n <> 3 then raise exception 'G4: expected 3 columns that are not a use, got %', n; end if;

  raise notice 'every_column_that_names_a_good: G1-G4 passed';
end $$;

rollback;
