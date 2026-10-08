# Outcome-label map: what export_prod_v1 can hand the value track (round 2)

Scope: every table that `research/flavor-lab/sql/export_prod_v1.py` exports, plus the outcomes the product records that the export leaves out (export v2 candidates, ADR 0263 ruling 25 F11).

Method: read-only. Product code was read from origin/main (HEAD ba9704b59, 2026-10-03) with `git show` and `git grep`. No production access, no data downloads. No signal was related to any label.

Evidence tags:
- [R] repo `path:line`. Lines cited in the baseline refer to `supabase/migrations/20260805000000_baseline_from_production.sql` on origin/main (B:line).
- [C] a command run in this session.
- UNVERIFIED: anything not checked.

Export file path, shortened below to `EXP`: `/Users/aldemirkonuk/Projects/worktrees/wine-inventory-6051ef/research/flavor-lab/sql/export_prod_v1.py`.

---

## 0. Headline

1. **Only two exported tables carry a realised, timestamped outcome with a live writer:**
   - `pos_checks`: covers, totals and tips per check. Its wine-line detail sits in `items` jsonb.
   - `inventory_transactions`: the stock-movement ledger.

   Three more have live writers but are thin or one-sided:
   - `server_sales`: manual entry by a manager.
   - `procurement_order_items`: the agreement side only; the received-side columns are never written.
   - `procurement_receipt_events`: door counts only.

   The other four are dead or a dimension:
   - `sales_events`: its writer is dead.
   - `wine_menu_prices`: nothing writes it.
   - `wine_popularity`: its writer is dead.
   - `pos_item_mappings`: a dimension; its rollups are stale.

   `master_wine_library` is a catalogue. Any "label" in it is either circular or not realised.
2. **The export cannot place a day in house-local time.** `restaurants` (timezone, coordinates, hours) is not exported [R EXP:39-50]. The product's own business date is a UTC slice [R apps/api-gateway/src/calendar/recorded-days.service.ts:95-101]. Three timestamps hold write time, not event time:
   - `inventory_transactions.transaction_date`
   - `procurement_receipt_events.occurred_at`
   - `pos_checks.imported_at`
3. **Person-guard leak:** `procurement_receipt_events.signed_by_initials` passes the PERSON regex and **would be exported** [C python re-run of EXP:34 → `signed_by_initials False`]. It holds a person's initials [R apps/api-gateway/src/procurement/receiving.service.ts:328]. Two free-text and JSON columns also pass the guard; whether they hold personal data is UNVERIFIED:
   - `inventory_transactions.metadata` and `reason`
   - `pos_checks.items`
4. **Unscoped exports:** `master_wine_library`, `wine_menu_prices` and `wine_popularity` go out for every house [R EXP:40-42, `False`]. That includes simulated houses, which sit in production unlabelled (ADR 0263 ruling 16, worktree ADR :35). `wine_popularity.restaurant_count` counts simulated houses too.
5. **History floor for a daily house-level test:**
   - At least 180 observed service days, which is the product's own weather-term floor [R .planning/decisions/0111-the-calendar-is-the-houses-day-book.md:299-303].
   - 365 days or more preferred. At r = 0.20 with modest autocorrelation, about 231 days are needed (§3).
   - The best-covered tenant had 22 days on 2026-09-03 [R 0111:78-79].
   - `pos_checks` held 0 rows until 2026-08-24 [R supabase/migrations/20260824190000_*.sql:5].

   **No live table can reach 180 real days before roughly 2027-02-20.** That date assumes a real house started posting on 2026-08-24, which is UNVERIFIED.

---

## 1. Per-table map: the 10 exported tables

The drops and scoping below are from [R EXP:39-50].

### 1.1 `sales_events`: scoped; drops server_name, server_id, pos_raw_data
- **Grain:** one row per POS line event [R B:5259-5286]. `inventory_id` is NOT NULL and an FK [R B:5259-5286].
- **Outcome columns:**
  - event_type, quantity (int), unit_price, total_price
  - stock_before, stock_after
  - sku, wine_id varchar(20)
- **Timestamps:**
  - `pos_event_timestamp` timestamptz NOT NULL, plus created_at and processed_at.
  - The derived columns day_of_week, hour_of_day, is_weekend and time_window are in an unknown zone. Nothing in the DDL names one (UNVERIFIED; no writer to read).
- **Writer:** `insert_sales_event` and `batch_insert_sales_events` in services/agent-orchestrator/core/database.py:1951-1963 (repository at :1388-1411) [R]. They have **no callers** [C git grep]. Nothing in the gateway writes the table [C]. **DEAD.**
- The product says it is empty: "pos_checks/sales_events/recommendation_actions are all empty today" [R supabase/migrations/20260817010000_enrichment_observed_at.sql:13].
- **History:** none is accruing.
- **Kill reason:** label not in hand.

### 1.2 `pos_checks`: scoped; drops server_name, server_external_id, raw
- **Grain:** one row per check, unique on (restaurant_id, source, external_check_id) [R B:4192-4209].
- **Outcome columns:**
  - covers, subtotal, total, tip
  - items jsonb, holding the per-line qty, price, is_wine, master_wine_id, inventory_id, sale_unit and sale_volume_ml [R apps/api-gateway/src/pos-hub/pos-hub.service.ts:492-503]
  - voided boolean NOT NULL default false: "Revenue readers MUST filter these out" [R supabase/migrations/20260824190000_*.sql:22-23]
  - correlation_id [R 20260805132000:62-63]
- **Timestamps:**
  - `opened_at` timestamptz NOT NULL and `closed_at`: event time, absolute instants. They are correct only if the adapter maps the POS's local time with an offset (UNVERIFIED per adapter).
  - `imported_at`: write time.
- **Writer:** the upsert at pos-hub.service.ts:528; the row is built at :506-527 [R].
  - Adapters: generic_webhook, csv_import, square, clover, toast [R apps/api-gateway/src/pos-hub/adapters/pos-adapters.ts:220-226].
  - **LIVE.**
- **Trap: SimPOS posts as `generic_webhook`** [R apps/api-gateway/src/simpos/simpos.service.ts:833]. So `source` cannot tell simulated checks from real ones. `raw`, which is dropped, may have been the only marker (UNVERIFIED).
- **History:** 0 rows before 2026-08-24 [R 20260824190000:5].
- **Label quality:** best in the export. House-day covers and revenue are the realised outcome behind ADR 0111 slice 9 (consumer exists, gated; see §4).

### 1.3 `server_sales`: scoped; drops member_id
- **Grain:** one row per (restaurant_id, member_id, service_date), unique index uq_server_sales [R B:5346-5357, B:11950].
- **Outcome columns:** covers, net_sales, wine_sales, checks. `source` defaults to 'manual'.
- **Timestamps:** `service_date` is a DATE typed by a manager (house-local by construction) [R B:5346-5357]. `created_at` is write time.
- **Writer:** apps/api-gateway/src/team/performance.service.ts:33-47 (upsert) and :73 (ingestBatch) [R]. Manual and manager-gated. **LIVE but human-entered.**
- **Dropped:** with member_id gone, rows can only be summed per house-day. That is correct for privacy and fine for a house-level test.
- **History:** unknown. It may be zero rows (UNVERIFIED).

### 1.4 `procurement_order_items`: scoped; drops notes
- **Grain:** one row per order line [R B:4474-4507].
- **Outcome columns:**
  - Agreement side: quantity, unit_type, bottles_per_unit, total_bottles (generated), quoted_unit_price, negotiated_unit_price, final_unit_price, line_total, free_goods_qty.
  - Later additions: price_uom and price_pack_size [R 20260905010000:64-68]; allowance, deposit, freight [R 20260905073000:74-81]; currency [R 20260905200000:73-74].
  - Received side: quantity_received, quantity_accepted, quantity_rejected, rejection_reason, received_sku, sku_match, vintage_match, received_vintage.
- **Timestamp:** created_at only, which is write time. The order dates live on `procurement_orders`, which is **not exported**.
- **Writer:** procurement.service.ts:1539-1613, a delete-then-insert. ":1595 One line per order today" [R]. **LIVE.**
- **Received-side columns: never written by the gateway** [C git grep, 0 hits]. Labels such as "share rejected" or "vintage swapped" are **not in hand**.
- **Missing:** the vendor (`provider_id`) is on `procurement_orders`, not exported. So no supplier-level outcome is possible from v1.

### 1.5 `procurement_receipt_events`: scoped; drops received_by, driver_name, damage_photo_path, notes
- **Grain:** one row per receipt act. Stages: signed_at_door, case_count, bottle_count, reconciled [R B:4575-4594].
- **Outcome columns:**
  - counted_qty, counted_uom, counted_qty_bottles, rejected_qty
  - From 20260901220000:54-141 [R]:
    - rejected_qty_bottles
    - outcome: accepted | short | refused
    - refusal_reason: wrong_wine | broken_case | temperature | other
    - expected_qty_bottles
  - invoice_qty_bottles, on reconciled rows only [R 20261116100900:55-63]
  - suggested_qty and suggestion_accepted [R 20260901200000:234-236]. These are **NOT written**: receiving.controller.ts:290-305 is a TODO, "NOT YET FORWARDED" [R].
- **Timestamps:**
  - `occurred_at` defaults to now(). The door writer does not set it [R receiving.service.ts:306-336], so it is write time.
  - `client_captured_at` holds the device's time.
- **Writers:** receiving.service.ts:306-336 (door) and procurement.service.ts:6510-6625 (reconciled) [R]. **LIVE.** The table is append-only [R 20261201120000].
- **Guard leak: `signed_by_initials` is exported** (§0.3).
- **Label:** short or refused per delivery is a realised outcome. Volume per house is likely tiny (UNVERIFIED until preflight).

### 1.6 `inventory_transactions`: scoped; drops performed_by, notes
- **Grain:** one row per stock movement [R B:3223-3252].
- **Outcome columns:**
  - transaction_type enum: sale, purchase, adjustment, transfer, waste, return, comp, reconciliation, initial, correction [R B:142-153]
  - source enum: pos, manual, order, mobile_count, reconciliation, system, import, api [R B:126-135]
  - quantity_change (int), quantity_before, quantity_after, unit_cost, total_cost
  - reference_type and reference_id, pos_transaction_id, order_id, reason, metadata jsonb
  - delivery_id [R 20260903160000:585-593]. wine_id became nullable [R 20260903171000:178-179].
- **Timestamp:** `transaction_date` = now() inside the RPC, which is **write time** [R 20260912163000_a_stock_write_names_its_house.sql:252-262]. A late POS sync stamps the sync day, not the sale day.
- **Writer:** `apply_stock_movement` [R 20260912163000:111-266]. **LIVE.** It never sets total_cost [R :252-262]. Callers:
  - pos-hub.service.ts:863
  - receiving.service.ts:491
  - inventory-ledger.service.ts:126-150
  - inventory.service.ts:1399
  - procurement.service.ts:4041/4083/5429/5452/6017
  - toast.service.ts:654/683 [R]
- **Gaps:**
  - Glass pours write a ledger row only when a bottle opens [R B:1181-1189]. Pours themselves go to `pour_events` (not exported) [R B:1193].
  - A zero-variance stock count writes no row [R 20260902190000:296].
  - Waste is reachable only through the generic DTO [R inventory-ledger.dto.ts:29]. No web page records waste [C git grep].
  - So "waste" and "shrinkage" labels are near-empty by construction.
- **Guard:** `metadata` comes from the client DTO [R inventory-ledger.service.ts:144]. It is free JSON, and its personal-data content is UNVERIFIED.

### 1.7 `pos_item_mappings`: scoped; no drops
- **Grain:** one row per (restaurant_id, source, external_item_id, item_name) [R B:4216-4228]. It is a **dimension**: is_wine, master_wine_id, inventory_id, category, sale_unit.
- **Rollups:** total_sales_count, total_revenue, last_sale_at [R 20260805132000:32-36] were backfilled once from toast_item_mappings [R :45-53]. Nothing maintains them [C git grep]. **Stale.** Using them as a label fails the "label not in hand" test.
- `sale_volume_ml` [R 20260825120000:26-44]: the header says "NOT APPLIED TO PRODUCTION … the founder applies it". Its production status is UNVERIFIED.
- **Writer:** pos-hub.service.ts:1185-1193 and pos-mapping-review.service.ts [R]. LIVE as a dimension.

### 1.8 `wine_menu_prices`: unscoped; no drops
- **Grain:** one row per (restaurant, wine, scan). Columns: menu_price, currency, source default 'menu_scan', scanned_at [R B:6451-6460].
- **Writer: none** [C git grep, 0 writers]. This matches judged K3, "no code writes `wine_menu_prices`".
- **Kill reasons:** label not in hand; no consumer. The table is also unscoped.

### 1.9 `wine_popularity`: unscoped; no drops
- **Grain:** one row per wine_id (restaurant_count, computed_at). An upsert overwrites it, so there is no history [R services/agent-orchestrator/jobs/trend_tasks.py:137].
- **Writer:** the celery beat entry "trend-metrics-nightly" [R services/agent-orchestrator/celery_app.py:133-135]. No celery worker or beat is in any deploy config [C git grep exit 1; CLAIMS row WINE-ML-NO-CELERY-IN-DEPLOY-CONFIG is open]. **DEAD.**
- **Kill reasons:**
  - A count of houses stocking a wine is not a realised outcome.
  - The count includes simulated houses.
  - It is a snapshot with no time series.

### 1.10 `master_wine_library`: unscoped; drops embedding, abv_percent_set_by
- **Grain:** one row per catalogue wine [R B:3468-3559].
- **Label-like columns:**
  - price_reference, retail_price_avg
  - rating_ws, rating_rp, rating_jr, critic_scores, quality_signals
  - vintage_quality, aging_potential_years
- **Timestamps:** scores_last_updated_at and enrichment_observed_at. Both are enrichment time, not market time.
- **Writer:** enrichment pipelines. LIVE as a catalogue.
- **Kill reasons:**
  - Ratings and prices are third-party attributes, not outcomes realised in a house.
  - Many came from enrichment that may itself use the lab's candidate signals, so they are circular (UNVERIFIED per field).
  - `provisional_for_restaurant_id` [R 20260906010000:124] would let simulated-house rows leak in, unless the lab filters it.

---

## 2. Columns the export drops, or should

| Table | Dropped | Effect on labels |
|---|---|---|
| sales_events | server_name, server_id, pos_raw_data | Moot: the table is dead |
| pos_checks | server_name, server_external_id, **raw** | `raw` may be the only SimPOS marker (UNVERIFIED). Covers, totals and items survive |
| server_sales | member_id | House-day sums only; fine |
| procurement_order_items | notes | None |
| procurement_receipt_events | received_by, driver_name, damage_photo_path, notes | `signed_by_initials` **leaks** [C] |
| inventory_transactions | performed_by, notes | `reason` and `metadata` leak free text (UNVERIFIED) |

Dropped implicitly, because the parent tables are not exported:
- house timezone, coordinates and hours (`restaurants`)
- vendor and order dates (`procurement_orders`)
- the cost-and-price dimension behind `inventory_id` (`restaurant_inventory`)

---

## 3. History floor for a daily time-series test

Synthetic calculation, no data [C python]. It assumes:
- a Fisher-z one-sided test at 80% power;
- n_eff = ((z_α + z_β) / atanh r)² + 3;
- calendar days = n_eff × (1+ρ)/(1−ρ), using Bartlett's AR(1) inflation.

| r | n_eff (α .05) | n_eff (α .025) | n_eff (α .01) | days at ρ=0.2 | days at ρ=0.4 |
|---|---|---|---|---|---|
| 0.15 | 274 | 347 | 443 | 411 | 639 |
| 0.20 | 154 | 194 | 248 | 231 | 358 |
| 0.30 | 68 | 85 | 108 | 102 | 158 |

Clusters (A7: effective N = clusters):

| Days | Week blocks | Month blocks |
|---|---|---|
| 90 | 12 | 3 |
| 180 | 25 | 6 |
| 365 | 52 | 12 |
| 730 | 104 | 24 |

Month blocks are too few below about two years. Use week blocks.

Floors by test:
- **Weather × covers, house-day:** at least 180 observed service days (ADR 0111 floor [R 0111:299-303]). Prefer 365 or more so each season is seen once. BH q = 0.10 pushes the effective α below 0.05.
- **Covers line alone:** at least 90 days, the product floor [R 0111:78, :299-303]. This is a benchmark, not an alpha test.
- **Per-wine daily series:** mostly zeros. Aggregate to house-day or house-week before testing. Per-wine needs years.
- **Procurement (short or refused):** effective N = deliveries, not days. A test at r = 0.2 needs at least 154 deliveries, which is likely years for one house (UNVERIFIED until preflight).

---

## 4. Each label against the round-one kill reasons

Kill reasons (from the judged second attack):
- no consumer
- closed arithmetic that already ships
- circular
- value of information too small
- label not in hand
- an ADR that already answers the question
- a licence that blocks shipping

| Label | Verdict |
|---|---|
| sales_events.* | **Killed:** label not in hand (dead writer) |
| wine_menu_prices.menu_price | **Killed:** label not in hand (no writer, K3); no consumer |
| wine_popularity.restaurant_count | **Killed:** not realised; includes simulated houses; dead writer |
| master_wine_library ratings and prices | **Killed:** circular or not a realised outcome |
| pos_item_mappings rollups | **Killed:** stale, so label not in hand |
| procurement_order_items received side | **Killed:** never written, so label not in hand |
| procurement_receipt_events.suggestion_accepted | **Killed:** not forwarded [R receiving.controller.ts:290-305] |
| **pos_checks covers per house-day** | **Survives:** live writer, realised. Consumer: ADR 0111 slice 9 (gated, unbuilt) [R 0111:299-303]. The product already uses the NWS licence. Risk: ADR 0111 already prescribes the method (RMSSE/pinball versus seasonalNaive [R 0111:295-298]). So the lab's added value is only a beaten benchmark, and the label is not yet long enough (§3) |
| pos_checks wine revenue per house-day (from items) | **Survives:** same as above. Needs is_wine in items [R pos-hub.service.ts:492-503]. LAB-PROGRAM.md:60 says no real house stocks a wine, so the wine share may be zero |
| inventory_transactions sale and waste | **Weak:** live, but transaction_date is write time; waste is near-empty; pours are elsewhere |
| procurement_receipt_events outcome short or refused | **Weak:** live and realised, but effective N is deliveries. Value of information is likely small. P1-2's revival condition ($50 wholesale or 36 bottles) still needs the export to show it |
| server_sales covers and net_sales per house-day | **Weak:** live but manual; a cross-check of pos_checks |

---

## 5. Export v2 candidates: outcomes the product records that v1 omits

Each table is listed with its definition [R] and writer [R]. All need the same person-column guard. They are listed by priority for the value track.

1. **`restaurants`** (timezone [B:3575], currency, created_at, latitude and longitude [20260807001252:50-51], operating hours [20260902210000:29]).
   - Blocks every daily test: without it, a day cannot be house-local.
   - Export only id, timezone, currency, created_at, coordinates rounded to 2 decimals, hours, and a data_origin label once ruling 16 lands.
   - Drop name and address.
2. **`analytics_day_exclusions`** [R 20260903091000:28]: days a manager ruled out (closures). It must mask the outcome series.
3. **`wine_consumption_log`** [R B:6379]: bottle or glass, quantity, volume_ml, unit_price, total_revenue, recorded_at.
   - Writer: pos-hub.service.ts:1055 [R].
   - It feeds the product's velocity, forecast and goals. This is the cleanest per-wine sales label.
   - Drop recorded_by.
4. **`pour_events`** [R B:4235]: pours, pour_ml, bottles_opened, created_at. Writer: record_glass_pour, called from pos-hub:828 [R].
5. **`menu_price_versions`** [R 20260805123951_pricing_agility.sql:33]: bottle_price, glass_price, unit_cost, effective_from and effective_to.
   - `change_source` ∈ {manual, agent_accepted, import, backfill} is an endogeneity marker [R :21-30].
   - Writers: menus.service.ts:1242, 20260922230400:107, 20260922230800:297 [R].
   - This is the price-elasticity label v1 lacks, since `wine_menu_prices` is dead.
6. **`weather_readings`** [R 20260903162000:53] and **`weather_observations`** [R 20260904140000:45].
   - Filled by the NWS hourly @Cron [R weather-prefetch.service.ts:51/121], "Default ON".
   - business_date is in the station's time zone. Meyhouse uses KPAO. precipitation_total_mm is NULL at KPAO.
   - These are the product's own forecasts as issued, so they can be tested forecast-as-issued with no look-ahead.
   - When the prefetch actually started in production is UNVERIFIED.
7. **`prediction_outcomes`** [R B:4255], written by day-record.service.ts:379-436 [R] as 'weather_forecast_vs_recorded_trading'. actual_value carries covers. It is the product's own forecast-versus-actual pairs, the benchmark that a lab entry must beat.
8. **`stock_counts`** [R 20260902190000:59]: expected_qty, counted_qty, variance_qty (generated), counted_at.
   - Writer: record_stock_count [R :204], called via inventory-ledger.service.ts:660 [R].
   - It is the only trace of zero-variance counts, and the shrinkage label.
   - Drop counted_by.
9. **`procurement_orders`** [R B:4514]: provider_id, status, requested_at, approved_at, shipped_at, expected_delivery_date, delivered_at, invoice_*, accepted_quantity, rejected_quantity, backorder_quantity, match_status.
   - Gives lead time, fill rate and supplier.
   - Drop approved_by, received_by, match_verified_by and notes.
10. **`deliveries`** [R 20260903160000:68] (writer delivery.service.ts:287) and **`delivery_line_acceptances`** [R 20260906163412:44]. Delivery state and per-line acceptance.
11. **`procurement_document_lines`** [R B:4377] and **`procurement_credits`** [R B:4339]. Invoice lines, and claimed versus credited amounts, giving a supplier-dispute outcome.
12. **`inventory_lots`** [R B:3171] and **`restaurant_inventory`** [R B:3259].
    - Cost basis and the current menu price behind `inventory_id`.
    - Needed to turn quantities into money in decision units (A4).
13. **`pos_unresolved_lines`** [R 20260805133000:12] (writer pos-hub.service.ts:953-967). Sales that never reached a wine. Without it the per-wine labels are silently biased.
14. **`recommendation_actions` and `recommendation_impressions`**. Act, dismiss and snooze labels on the product's recommendations. This is the only direct "did advice get used" outcome, the P1-3 successor's need (`0193-*.md:547-548`). They were empty on 2026-08-17 [R 20260817010000:13]; current counts are UNVERIFIED.
15. **`vendor_price_observations`** [R 20260805154027:50], plus `menu_changes`, `restaurant_wine_roster`, `glass_pour_tracking` and `restaurant_tables`. Lower priority.

---

## 6. Unknowns (the preflight answers most of them)

- Row counts per house for every table. Run `--preflight`.
- Whether Meyhouse Palo Alto or Sim Bistro have any `pos_checks` rows, and from what date.
- Whether `pos_item_mappings.sale_volume_ml` is applied in production.
- Sim Bistro's timezone, and whether it is real or simulated (ruling 16 label still owed).
- Personal data in `inventory_transactions.metadata` and `reason`, and in `pos_checks.items`.
- Whether `pos_checks.raw` would have marked SimPOS rows.
- Whether the NWS weather prefetch runs in production, and since when.
- Whether `server_sales` has any rows.
- Whether the POS adapters store `opened_at` with the venue's offset.
