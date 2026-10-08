# Decision map: what Mudavym decides, automates or advises today that a better prediction could change

Round 2, value track (ADR 0263 ruling 20). This sweep read code only, from origin/main at ba9704b59, using `git show` and `git grep` [C]. It ran no production query, downloaded no data, and opened no sealed file.

Evidence tags:
- [R] means a path:line on origin/main.
- [C] means a command was run.
- [W] means a web quote.
- UNVERIFIED means no evidence is in hand.
- **EST** marks every frequency and cost figure. Each is an estimate from stated assumptions, and none is measured.

## 0. Ground truth that bounds every entry

1. **Real houses.** About 10 production restaurants exist and at most 2 are real. One is Meyhouse Palo Alto, recorded as "3 members / 50 inventory rows" (`apps/api-gateway/src/communications/scheduled-tenants.service.ts:84` [R]). The other is Sim Bistro, which the founder called real on 2026-09-05; that ruling has not been re-verified here (UNVERIFIED). Simulated houses are unlabelled (ruling 16).
2. **No real house stocks wine.** The record says "no real house stocks a wine", and 161 of 173 stocked wines sit in Sim houses (LAB-PROGRAM.md:60 [R, worktree]). On 2026-09-02, 53 of production's 72 inventory rows had a NULL wine_name (`apps/api-gateway/src/procurement/recurring-orders.service.ts:766` [R]). So every wine-specific decision below is exercised today mainly by simulated houses.
3. **Scheduled jobs are opt-in.** `ScheduledTenantsService` enumerates only `DEFAULT_RESTAURANT_ID`, plus houses that have a `restaurant_feature_flags` row `scheduled_communications` (scheduled-tenants.service.ts [R]). weather.service.ts says one of fourteen production tenants is served [R].
4. **POS data is thin.** There are 173 pos_checks rows, 129 of them with covers, across 26 distinct days, 22 of which are at one restaurant (`.planning/decisions/0111-*.md:143` [R]).
5. **The v1 export cannot score most decisions.** `export_prod_v1.py:39-50` [R, worktree] exports these tables: master_wine_library, wine_menu_prices, wine_popularity, sales_events, pos_checks, server_sales, procurement_order_items, procurement_receipt_events, inventory_transactions and pos_item_mappings.
   - It does **not** export:
     - restaurant_inventory (par `threshold_min`, `stock_live`, `target_price`);
     - wine_consumption_log (the demand series behind inventory science);
     - recurring_orders, price_history, provider_promotions;
     - procurement_orders (requested/delivered timestamps);
     - shifts, menu_price_versions, analytics_day_exclusions;
     - weather_forecasts and weather_observations.
   - Lead time can be recovered only in part, from `procurement_order_items.created_at` to `procurement_receipt_events.occurred_at` (baseline column listing [C]).
6. **"INACTIVE" flags label code; they do not switch it.** The registry note reads: "nothing reads a per-restaurant flag for it" (`apps/api-gateway/src/settings/feature-flag-registry.ts:212-213` [R]). So `enable_predictive_analytics`, which points at `engine/forecasting.ts` (:268-269), does **not** stop the live `/analytics/forecast` endpoint. Likewise `enable_recurring_orders` (:246-247) names the orchestrator agent and does not gate the gateway cron.
7. **Production state of the env switches is UNVERIFIED** (no Railway access). The switches are:
   - `NOTIFICATION_PRODUCERS_ENABLED`;
   - `COMMODITY_ALERT_DARK` and `COMMODITY_FETCH_FLAG`;
   - `AGENT_RECURRING_ORDER_AGENT_ENABLED`;
   - `RECURRING_REMINDER_FLAG`;
   - `CALENDAR_REMINDERS_ENABLED`;
   - `ENABLE_SELF_EVOLUTION`;
   - `FEATURE_SOMMELIER_AI` and `FEATURE_MENU_ANALYZER`.

## Cost assumptions behind every EST

- **Wholesale bottle: $15.** This is the round-1 judged-doc assumption (`reattack_out/judged_amendments_md.md`, P1-2).
- **List price: about 3× wholesale.** That gives about $30 of gross margin per bottle sold (EST).
- **Holding cost: 26% a year.** This is `HOLDING_RATE = 0.26` (`apps/api-gateway/src/analytics/analytics.service.ts:59` [R]). It works out to about $0.075 per bottle per week.
- **Stockout loss.** About 50% of lost demand is assumed to substitute to another item (EST). A stockout of an item selling 0.3 bottles a day, lasting 4 days, then loses about 0.5 × 0.3 × 4 × $30 ≈ **$18** (EST).
- **Loaded labour: about $22 an hour** (EST, U.S. server or line cook). One surplus 5-hour shift costs about **$110** (EST).
- **Frequencies assume a house the size of Meyhouse** (50 inventory rows, 1 to 3 deliveries a week; EST). None is measured.

---

## A. Ordering, par levels, reorder points

### D01. Par level (`threshold_min`) per item
- **What is decided:** the stock level at which an item counts as low. Every low-stock alert and every orchestrator proposal keys on it.
- **Who acts:** the owner or manager, by hand, in the inventory edit or add flow.
- **Code:**
  - `inventory.service.ts:990`: `threshold_min: dto.thresholdMin || 6` [R].
  - `:1345`: `line.thresholdMin ?? 6` [R].
  - The DB default is `threshold_min integer DEFAULT 3` (baseline_from_production.sql:3269 [R]).
  - There is also `restaurants.default_threshold_min` (:3580 [R]).
- **Inputs now:** a human guess, or the default 6 or 3. No demand, lead-time or variance input exists.
- **Live or dark:** live, ungated.
- **Frequency:** about 0 to 5 edits per week, plus one at every item creation (EST).
- **Cost of one wrong call:**
  - Too low means one stockout per cycle, about $18 an event (EST).
  - Too high means the alert never fires usefully, and the excess stock costs about $0.075 per bottle per week (EST).
- **Forecast hook:** par = forecast demand over lead time plus safety stock. This is a `suggested par` the owner accepts, which keeps ADR 0103's human gate in place.

### D02. Low-stock severity and alert (critical, low, at par)
- **What is decided:** whether to page the manager now, put the item in the daily digest, or stay silent.
- **Who acts:** the system notifies; the manager decides whether to order.
- **Code:**
  - `common/stock-status.ts:42-68`: `CRITICAL_RATIO = 0.5`; ratio ≤0.5 is critical, <1 is low [R].
  - `notifications/low-stock-alerts.service.ts:217`: edge sweep `@Cron("*/2 * * * *")` [R].
  - `:250`: digest `@Cron("0 * * * *")`, once per house-local day [R].
  - `:61`: `criticalImmediate: true` [R].
  - `:1281`: `threshold_min ?? par_level ?? 10` [R].
- **Inputs now:** `stock_live / threshold_min` only. No velocity and no lead time enter.
- **Live or dark:** live for every house with a below-par row, with no opt-in.
- **Frequency:** 7 digests a week plus about 0 to 10 critical edges (EST).
- **Cost of one wrong call:**
  - A false critical page costs attention: alert fatigue, unpriced.
  - A missed real one costs about $18 (EST).
- **Forecast hook:** rank alerts by P(stockout before the next delivery), not by a static ratio.

### D03. `inventory_analytics.reorder_suggested`
- **What is decided:** a boolean, "reorder now".
- **Who acts:** it is read by `inventory.service.ts:233-235` [R]. Which UI surface shows it is UNVERIFIED.
- **Code:**
  - VIEW `inventory_analytics` (baseline:3332 [R]).
  - Velocity is `sold_30d/30` (:3348).
  - `reorder_point = GREATEST(1, ceil(velocity*10))` (:3379-3381 [C sed]).
  - `reorder_suggested` is on_hand ≤ that (:3382).
- **Inputs now:** sales over the trailing 30 days from `inventory_transactions` of type `sale`, with a hard-coded 10 days of cover.
- **Live or dark:** live (it is a view).
- **Frequency:** recomputed on every read, so effectively continuous.
- **Cost of one wrong call:** the same as D04.
- **Forecast hook:** replace the fixed 10 days with lead time plus review period, and replace the trailing mean with a forecast.

### D04. `stockout_imminent` recommendation, and the reorder list from inventory science
- **What is decided:** "Place the order today — reorder point is N bottles". It fires when stockoutProbability > 0.4.
- **Who acts:** the manager, on `/recommendations`, which is LIVE_IN_CODE.
- **Code:**
  - `analytics/recommendations.service.ts:311-323` [R].
  - The caller uses the defaults (`getInventoryScience(restaurantId)`, :190 [R]).
  - `analytics.service.ts:571-574`: `serviceLevel ?? 0.95`, `leadTimeDays ?? 7` [C].
  - `:616`: `orderingCost = 25 // assumption` [C].
  - `engine/inventory-science.ts:219-233`: stockoutProbability = `1 - normalCdf((onHand-mu)/sigma)` [R].
  - safetyStock :154, reorderPoint :175 [R].
- **Inputs now:**
  - `wine_consumption_log` over 90 days (`loadConsumption`, :204-233 [R]);
  - **lead time fixed at 7 days**;
  - demand under a normal approximation.
- **Live or dark:** live.
- **Frequency:** recomputed on each `/recommendations` read. About 0 to 5 distinct fires per week (EST).
- **Cost of one wrong call:**
  - A missed stockout costs about $18 (EST); for an A-class by-the-glass pour, perhaps $50 to $100 (EST).
  - A false "order today" costs early capital and a possible rush fee, about $1 to $10 (EST).
- **Forecast hooks:**
  1. **Measured lead time already exists and is not used.** `vendor-terms/term-inference.ts:1-50` [R] infers lead time per vendor.
  2. Bottle sales are intermittent, low-count demand, where a normal approximation is miscalibrated. Better models are negative binomial or Croston/TSB, or a quantile model.
  3. The advice `revenue_concentration` → "raise service level to 98%" (:536 [R]) is never wired back; the caller still passes 0.95.
- **Label:** a future stockout (stock_live = 0) is observable. It needs wine_consumption_log and the inventory history, which are not in export v1.

### D05. /reports inventory-science register (reorder point, safety stock, stockout probability, days of cover)
- **What is decided:** advisory display.
- **Who acts:** the owner.
- **Code:**
  - `apps/web/src/pages/reports/next/rp-registers-house.tsx:504-592` [C].
  - The path `/analytics/inventory-science/${rid}` is at :516 [C].
  - The controller is `analytics.controller.ts:203-212`, with query `leadTimeDays` defaulting to 7 [R].
- **Inputs now:** the same engine as D04.
- **Live or dark:** live.
- **Frequency:** about 1 to 3 views a week (EST).
- **Cost of one wrong call:** indirect, through D04.
- **Forecast hook:** the same as D04.

### D06. 14-day demand forecast (Holt-Winters), and the "forecast gap" insight
- **What is decided:** displayed expected demand, and an insight when the 7-day holdout misses.
- **Who acts:** the owner reads it. No automated consumer exists.
- **Code:**
  - `analytics.service.ts:795-860`: Holt-Winters with α .3, β .05, γ .3, period 7, horizon 14; it falls back to Holt and then SES; MASE is measured against seasonal naive [R].
  - Endpoint: `analytics.controller.ts:262` [R].
  - Web: `rp-registers-trade.tsx:479` (`/analytics/forecast/${rid}?horizon=14`) [C].
  - Insight: `insights/insight-generator.service.ts:878-915` [R], run hourly over every restaurant (`insight-scheduler.service.ts:46` [R]).
- **Inputs now:** the daily sales series, with closed days excluded (`day-exclusions.service.ts` [R]).
- **Live or dark:** live. The registry's `enable_predictive_analytics` does not gate it (§0.6).
- **Frequency:** hourly compute, about 1 to 3 reads a week (EST).
- **Cost of one wrong call:** nothing directly, because nothing consumes the forecast. **This forecast is the missing input to D01-D04, D08 and D22.**
- **Forecast hook:** add exogenous covariates (weather, holidays, events) and feed the forecast into the decisions.

### D07. Inventory command page runway flags ("Stockout risk" ≤3 days, "Reorder soon" ≤5 days)
- **What is decided:** a per-row nudge.
- **Who acts:** the manager on /inventory (App.tsx:370 [R]).
- **Code:**
  - `apps/web/src/pages/inventory/command/bits.tsx:16` `runwayDays` [C].
  - `InventoryCommandPage.tsx:546` and `:548` [C].
- **Inputs now:** on-hand divided by velocity. The velocity source within `useInventoryPage` is UNVERIFIED.
- **Live or dark:** live.
- **Frequency:** continuous display. About 0 to 10 actionable rows a week (EST).
- **Cost of one wrong call:** the same as D04.
- **Forecast hook:** compare runway with vendor lead time from term-inference.ts, not with fixed 3 and 5 days.

### D08. Recurring order quantity (fixed template)
- **What is decided:** how many units go on a standing order each cycle.
- **Who acts:**
  - The cron creates the order.
  - Approval is required by default: `auto_approve ?? false` (:426) and approval_needed (:466-467) [C].
- **Code:**
  - `procurement/recurring-orders.service.ts`. The template carries a fixed `quantity` (:33-60 [R]).
  - `@Cron("0 8 * * *") executeDueRecurringOrders` (:707-749 [C]), filtered only on `active=true` and `next_order_date <= today` (all houses, with no opt-in) [C].
- **Inputs now:** a quantity typed once. No on-hand and no forecast enter.
- **Live or dark:**
  - The cron is live and ungated.
  - The 06:00 reminder is gated by `RECURRING_REMINDER_FLAG` (:319-329 [C]).
  - `apps/web/src/pages/RecurringOrders.tsx` exists, but no `RecurringOrders` route was found in App.tsx [C]. The authoring surface therefore looks unrouted.
  - The production template count is UNKNOWN (not exported).
- **Frequency:** about 1 to 2 cycles a week per template (EST).
- **Cost of one wrong call:**
  - Each cycle costs about |order − (forecast + SS − on_hand)| × $15 in capital moved, plus a stockout (about $18) when the order is short (EST).
  - Over-ordering compounds every cycle, because the quantity ignores on-hand.
- **Forecast hook:** order-up-to S = forecast over (review + lead) + SS − on_hand − on_order.

### D09. Cellar "Order more" default quantity
- **What is decided:** the pre-filled quantity, which acts as an anchor.
- **Who acts:** the manager, by hold-to-approve (`OrderCeremony.tsx`).
- **Code:**
  - `apps/web/src/pages/cellar/next/BottleLeaf.tsx:195` `useState(6)` [C].
  - By contrast, `NewOrderSheet.tsx:99` starts blank [R].
- **Inputs now:** the constant 6.
- **Live or dark:** live, but in practice only Sim houses stock wine (§0.2).
- **Frequency:** about 0 to 3 a week (EST).
- **Cost of one wrong call:** an anchoring error of a few bottles, about $15 to $45 in capital moved (EST).
- **Forecast hook:** default to the D08 order-up-to quantity.

### D10. Ask-AI reorder proposal (LLM)
- **What is decided:** the LLM proposes items and quantities; on approval, ProposalCard creates a draft order.
- **Who acts:** owner or manager on /ask.
- **Code:** `ask-ai/ask-ai-actions.ts:112-179`, `MAX_REORDER_QUANTITY = 500` [R].
- **Inputs now:** whatever the tool context carries. Whether that includes a forecast is UNVERIFIED.
- **Live or dark:** live.
- **Frequency:** about 0 to 2 a week (EST).
- **Cost of one wrong call:** the same per-line cost as D08.
- **Forecast hook:** put the D04 and D08 numbers into the tool context, so the LLM stops inventing quantities.

### D11. Orchestrator par-crossing reorder proposal
- **What is decided:** a one_tap_actions proposal with quantity `reorder_quantity or threshold_min*3`.
- **Who acts:** nobody yet.
- **Code:**
  - `services/agent-orchestrator/agents/procurement_agent.py:370-372` [C].
  - `PROPOSAL_EXECUTOR_EXISTS = False` (:175 [C]).
  - It is fed by the POS pipeline through buffer_manager.py:284/:451, which is dormant [R].
  - No `reorder_quantity` column exists in any migration [C].
- **Live or dark:** **dark.** The registry's `enable_auto_procurement` names this path (:241-243 [C]).
- **Frequency:** 0.
- **Cost of one wrong call:** none today.
- **Forecast hook:** the same as D08, if it is ever armed.

## B. Receiving and substitutions

### D12. Receiving discrepancy acceptance (short ship, over ship, price variance, damaged, wrong venue)
- **What is decided:** accept, reject or flag each line at the door.
- **Who acts:** the receiver, through a human gate (ADR 0103 D6, :112 [R]).
- **Code:**
  - `procurement/canonical/delivery.service.ts:55-66` REASON_CLASSES [R].
  - `accept()` :653-700 [R].
- **Inputs now:** document versus order matching.
- **Live or dark:** live (/receiving).
- **Frequency:** 1 to 3 deliveries a week, about 0 to 2 discrepant lines (EST).
- **Cost of one wrong call:** the line's value, about $15 to $200 (EST). This is not a forecast decision.
- **Forecast hook:** a **prior on each vendor's short-ship rate** could pad D08 and D04, or move orders to another vendor. The label (receipt events) **is in export v1**.

### D13. Substitution and vintage-change acceptance (ADR 0103 D7)
- **What is decided:** take the substitute or reject it.
- **Who acts:** the receiver.
- **Code:**
  - `procurement/documents/line-matcher.ts:20-26` and `:168-180`: a vintage or format difference counts as "substitution" [R].
  - ADR 0103 D7 :119-120 [R].
- **Live or dark:** live.
- **Frequency:** about 0 to 1 a week (EST).
- **Cost of one wrong call:** about $0.02 of value of information per substitution, against $3.82 for perfect information.
- **Round 1 verdict:** **killed** (judged_amendments_md.md, P1-2). It revives only at ≥$50 wholesale or ≥36 bottles.

## C. Counts, waste, expiry

### D14. Count cadence ("Count overdue" after 21 days; weekly audit reminder)
- **What is decided:** which items to count, and when.
- **Who acts:** the manager.
- **Code:**
  - `bits.tsx:36` `COUNT_DUE_DAYS = 21`; flag at :46 [C].
  - `InventoryCommandPage.tsx:552` [C].
  - `communications/scheduled-tasks.service.ts:728` and `:771`: Monday 07:00 audit reminder, `threshold_min || 10` (opt-in tenants only) [R].
- **Inputs now:** days since the last count, the same for every item.
- **Live or dark:** the flag is live; the reminder is opt-in.
- **Frequency:** 1 cadence a week (EST).
- **Cost of one wrong call:** undetected shrink on high-value items, about $15 to $60 per missed bottle (EST).
- **Forecast hook:** a **shrink-variance prior per item** for cycle counting (count where E[|book − actual|] × value is largest). The label is count corrections in `inventory_transactions`, which **is in export v1**, though the existence of an adjustment type is UNVERIFIED.

### D15. Dead stock and clearance
- **What is decided:** discount or 86 an item.
- **Who acts:** owner or manager.
- **Code:**
  - `dead_stock` = no sale in 90 days and on_hand > 0 (baseline:3389 [C]).
  - `recommendations.service.ts:325-342` `dead_stock_capital`: "discount to cost after two weeks" [R].
  - `InventoryCommandPage.tsx:543`: "consider clearance/86" [C].
- **Inputs now:** a fixed 90-day window and a fixed markdown rule.
- **Live or dark:** live.
- **Frequency:** about 0 to 3 items a week (EST).
- **Cost of one wrong call:**
  - Clearing too early forfeits margin, about $30 × units minus the clearance price (EST).
  - Clearing too late holds capital, at $0.075 per bottle per week, plus spoilage risk for beer and food (EST).
- **Forecast hook:** a **sell-through hazard prior** (P(sale within k weeks | price, item, age)) and markdown optimisation.

### D16. Waste and expiry: no decision exists
- **Code:**
  - `analytics/goal-scenarios.ts:465`: "Nothing in this gateway records waste as an event" [R].
  - The `inventory_transaction_type` enum includes `waste` (baseline:142-153 [R]).
  - No expiry logic was found [C grep].
- **Live or dark:** none.
- **Frequency:** 0.
- **Verdict:** **no consumer.** It is the same kill reason as round 1.

## D. Pricing and margin

### D17. Margin-to-target price advice (ADR 0193)
- **What is decided:** raise, lower or keep the menu price, against a target margin.
- **Who acts:** the owner, in `HousePriceCell.tsx` on /inventory, through `services/api/pricing.ts:110` (GET advice) and `:120` (accept) [R].
- **Code:** `pricing/margin-to-target.ts:123` `adviseToTarget`; `glassCostFrom` :112 [R].
- **Inputs now:** cost and target margin. The price is `cost/(1−target)`.
- **Live or dark:** live.
- **Frequency:** about 0 to 5 a week (EST).
- **Round 1 verdict:** **killed** (closed arithmetic that already ships, and a circular label; P1-3).
- **Successor:** demand-aware advice, which needs a new ADR (0193:547-548 [R]).

### D18. Plowhorse repricing (+5-8%), and menu-engineering quadrants
- **What is decided:** raise the price of popular, low-margin items.
- **Who acts:** the owner.
- **Code:**
  - `recommendations.service.ts:349` (fires at ≥2 plowhorses) [C].
  - `advanced-analytics.service.ts:255-286`: quadrants, null when cost is missing [R].
- **Inputs now:** popularity and margin ranks, and a fixed 5-8% step.
- **Live or dark:** live.
- **Frequency:** about 0 to 1 a week (EST).
- **Cost of one wrong call:** the volume lost to the elasticity. For example, +6% on a $45 bottle selling 3 a week, with elasticity −1.5, gives about +$2.4 a week if the elasticity is right and about −$4 a week if it is −3 (EST).
- **Forecast hook:** an **elasticity prior**. The label is price changes paired with demand response, which needs menu_price_versions; that table is **not exported**.

### D19. Market-delta price flag ("Priced X% under market — margin opportunity" / "Cost X% above market — review supplier")
- **What is decided:** reprice, or challenge the supplier.
- **Who acts:** the owner.
- **Code:**
  - `bits.tsx:23-24` `marketDeltaPct`; it fires at ≥15% or ≤−5% (:48-49) [C].
  - marketPrice = `retailPriceAvg` (`useInventoryPage.ts:217` [R]).
  - `InventoryCommandPage.tsx:555` and `:559` [C].
- **Inputs now:** `master_wine_library.retail_price_avg`, when it is filled.
- **Live or dark:** live, wine rows only.
- **Frequency:** about 0 to 5 flags a week (EST).
- **Cost of one wrong call:** a wrong "market" anchor (EST):
  - a false "under market" leads to a price raise and lost volume;
  - a false "cost above market" leads to supplier churn.
- **Forecast hook:** a **fair-price prior** for the item (vintage, producer, region, ratings), with an interval. The flag could then fire on posterior probability, not on a point estimate. This is the lab's nearest link to a live consumer. Its fill rate is measurable from preflight (export v1 includes master_wine_library).

### D20. Data-hygiene pricing rules (`puzzle_activation`, `margin_target_unset`, `pour_size_unconfirmed`, `price_locks_to_review`, `margin_advice_blind`)
- **Code:** `recommendations.service.ts:363`, `:386`, `:455`, `:476` and `:507` [R].
- **Live or dark:** live.
- **Verdict:** these are prompts to fill data, not predictions. **No forecast hook.**

### D21. Menu plan and price locks
- **What is decided:** menu versions and locked prices.
- **Who acts:** the owner.
- **Code:** `MenuPlan.tsx` and `LockedPrices.tsx` [R].
- **Live or dark:** live.
- **Forecast hook:** through D17 and D18 only.

## E. Promotions, supplier price and communications

### D22. Promotion take-or-skip (offer worth)
- **What is decided:** take or skip a supplier offer. The grade says "Nothing here acts on an offer".
- **Who acts:** owner or buyer on /promotions.
- **Code:** `promotions/offer-grade.ts:1-80` [R] (ADR 0144/0165).
  - Worth = (lowest other vendor price − the offer's derived price) × **the house's past purchase quantity in the window**.
  - The worth is withheld when the offer is not shown to qualify, or when the comparison price is stale.
- **Inputs now:** past quantity serves as the demand proxy.
- **Live or dark:** live, from `provider_promotions` (not exported).
- **Frequency:** about 1 to 5 offers a week (EST).
- **Cost of one wrong call (EST):**
  - A skipped good offer forfeits about 5-15% of a $100 to $500 buy, so $5 to $75.
  - A forward-bought quantity beyond demand holds capital at $0.075 per bottle per week, plus a dead-stock risk.
- **Forecast hook:** replace past quantity with **forward demand over the offer horizon**, and net the holding cost (forward-buy EOQ).

### D23. "Buy while it is cheap" (price below the 30-day average)
- **What is decided:** buy now, or wait.
- **Who acts:** the owner.
- **Code:**
  - `vendor-intel/price-below-average.ts` [R].
  - Web box: `apps/web/src/pages/notifications/next/useMarketPrice.ts:137` [R], live.
  - The producer is `market-price.producer.ts`, behind `NOTIFICATION_PRODUCERS_ENABLED`, whose production state is UNVERIFIED.
  - /vendor-prices uses `vendorIntel.ts:212` [R].
- **Inputs now:** the current price against the 30-day mean.
- **Live or dark:** the box is live; the producer's state is UNVERIFIED.
- **Frequency:** about 0 to 3 a week (EST).
- **Cost of one wrong call:** buying into a dip that keeps falling, or one that is noise, costs about 2-5% of the buy plus excess holding (EST).
- **Forecast hook:** a **price-path forecast** (mean reversion versus trend, per vendor and item), plus D22's demand.
- **Label:** price_history, which is **not exported**.

### D24. Commodity buy-ahead
- **What is decided:** buy ahead of a commodity move.
- **Who acts:** nobody. The service records verdicts only.
- **Code:**
  - `commodity/cadence-value.ts:1-50`: the money is withheld unless pass-through is stated [R].
  - `commodity-alert.service.ts:59` `COMMODITY_ALERT_DARK`: it never sends [R].
  - A context line appears on /notifications (MarketIndexPanel) [R].
- **Live or dark:** **dark**, with the env state UNVERIFIED.
- **Frequency:** 0 actions.
- **Cost of one wrong call:** none today.
- **Forecast hook:** a **pass-through prior** (commodity index to the supplier's invoice price). That needs invoice price history, which is not exported.

### D25. Vendor concentration (HHI > 0.4) and spend acceleration (pace > 30%)
- **Code:** `recommendations.service.ts:524` and about `:567` [R].
- **Live or dark:** live.
- **Forecast hook:** weak. The spend-pace alert could use a seasonal spend forecast to cut false alarms.

### D26. Negotiation reply: target price and recommended action
- **What is decided:** accept, counter, clarify or escalate on a supplier email, and the target price to counter at.
- **Who acts:** the manager approves with one tap. Auto-send is false.
- **Code:** `common/orchestrator/inbound-responder.service.ts`:
  - Haiku 4.5 (:19) [R];
  - targetPrice = negotiated ?? quoted ?? `inventory.target_price` ?? final (:266-270) [R];
  - the action set (:743) [R];
  - no binding language (:729-730) [R];
  - 2-minute undo (:28) [R].
- **Flags:** `enable_ai_negotiation` defaults true; `enable_ai_autonomous_send` false; flag reads at :1028 and :1052 [R].
- **Inputs now:** the last price seen, or a typed target price.
- **Live or dark:** live as drafting, with a human sending.
- **Frequency:** about 0 to 3 supplier emails a week (EST).
- **Cost of one wrong call:** countering too high leaves about 2-8% of a line on the table; too low risks the supply (EST).
- **Forecast hook:** a **fair-price prior** (the same model as D19), plus P(accept | counter).

### D27. Lead-time inference is computed and never consumed
- **Code:**
  - `vendor-terms/term-inference.ts:1-50` [R] infers delivery weekdays, lead time, a cutoff bracket and a minimum upper bound.
  - D04 still uses `leadTimeDays ?? 7` (`analytics.service.ts:574` [C]).
- **Verdict:** this is a plumbing gap, not a model. Wiring it in is a zero-model change that sharpens D01-D08. It was **flagged as a candidate rather than as alpha**, because it is a known-better input.

### D28. Scheduled communications timing (daily SMS 09:00, weekly email Monday 08:00, midday low stock, delivery ETA 17:00, event prep, custom reminders every 15 minutes)
- **Code:** `communications/scheduled-tasks.service.ts:268`, `:303`, `:371`, `:441-442`, `:492`, `:613`, `:783` and `:839` [R].
- **Live or dark:** opt-in tenants only (Meyhouse) [R].
- **Frequency:** about 15 sends a week (EST).
- **Forecast hook:** send relative to each vendor's cutoff (D27) rather than on a fixed clock. Money is small.

## F. Insights, digest, menu and drinks

### D29. Basket-lift pairing promotion
- **What is decided:** promote pair X with Y.
- **Who acts:** the owner, from `/recommendations` `pairing_promotion` (:599 [C]).
- **Code:** `insight-generator.service.ts:1326-1331`: `transactions.length >= 10`, then `pairs.find(p => p.lift > 1.3 && p.pValue < 0.1)` [C]. It runs hourly over every house.
- **Inputs now:** co-occurrence counts.
- **Live or dark:** live.
- **Frequency:** about 0 to 1 a week (EST).
- **Cost of one wrong call:** a promotion that lifts nothing costs menu space and staff push, about $10 to $50 a week (EST).
- **The prior here is a statistical fix, not a forecast.**
  - Many pairs are tested at p<0.1 per pair, with **no multiplicity correction**, and `find` takes the first that passes.
  - An empirical-Bayes shrinkage prior on lift, or BH across pairs, would cut false discoveries.
  - The label (sales_events and pos_checks) **is in export v1**, but the real-house volume is tiny (§0.4).

### D30. Weekday-baseline rules (`sales_below_weekday_baseline` below −8%, `weekly_demand_slide` below −10%, `weekday_gap`)
- **What is decided:**
  - adjust staffing or run a suggestion (:273);
  - react to a slide (:296);
  - move deliveries and counts to the worst day, with a worst-day offer (:551).
- **Who acts:** the owner.
- **Code:** `recommendations.service.ts:273`, `:296` and `:551` [C].
- **Live or dark:** live.
- **Frequency:** about 0 to 2 a week (EST).
- **Cost of one wrong call:** a false alarm triggers a needless offer or schedule change, about $20 to $110 (EST).
- **Forecast hook:** a baseline with weather and holiday covariates, so a rainy Tuesday is not reported as a slide.

### D31. Concentration, staff-spread and goal rules (`revenue_concentration`, `staff_spread`, `goal_behind_*`)
- **Code:** `:536`, about `:586`, about `:620-640` [R].
- **Live or dark:** live.
- **Forecast hook:** `goal_behind_*` could compare against a forecast trajectory rather than a linear pace. Money is small.

### D32. Sommelier AI, menu analyzer, visual verification
- **Code:**
  - `services/agent-orchestrator/agent_registry.py:159-171`: ON_DEMAND, env-gated [R].
  - Registry entries: `feature-flag-registry.ts:249-264` [C].
- **Live or dark:** **dark.** ON_DEMAND agents never start, because nothing calls `get_or_create`.

### D33. Drinks page sweetness, shown as fact
- **Code:** `BottleLeaf.tsx:171` [R, from the judged doc].
- **Verdict:** a label display, not a money decision. Its relevance is to the flavor lab only.

## G. Staffing

### D34. Shift building against the labour target
- **What is decided:** how many people, and when.
- **Who acts:** the manager builds shifts by hand. The system shows weekly labour cost against `labor_target_pct`, whose column default is 28.
- **Code:** `team/schedule.service.ts:1260-1300` [R].
- **The covers forecast does not exist.**
  - "Slice 9" is unbuilt, and is withheld below 90 observed service days (`day-record.service.ts:43-44` [R]; ADR 0111:77-79, :255-300 [R]).
  - Weather is display only: "NOTHING IS EVER COMPUTED HERE" (`weather/weather.service.ts:1-45` [R]).
- **Live or dark:** shifts are live. A forecast-driven staffing decision is **unbuilt**.
- **Frequency:** 1 schedule a week, about 10 to 30 shifts (EST).
- **Cost of one wrong call:**
  - One surplus 5-hour shift costs about $110 (EST).
  - One short shift costs lost covers and service quality, unpriced.
- **Forecast hook:** a covers forecast with weather (CDS ERA5 for training; NWS for live) feeding the shift template.
- **Data:** 26 distinct days with covers (§0.4) is far below the 90-day gate the ADR already sets. ADR 0111 already answers when to build it.

---

## Top 10: where a forecast or a prior could move the most money

The ranking weighs money per wrong call × frequency × (a live consumer exists) × (a label is obtainable). Every money figure is EST. Each entry ends with the round-1 kill test it must survive.

1. **D04 + D27: stockout probability and reorder point.**
   - It is live, it fires orders, and it uses a **fixed 7-day lead time while the measured lead time sits unused**, under a normal approximation on intermittent demand.
   - Kill test: is this "closed arithmetic"? Only the lead-time wiring is. The demand distribution is a genuine prediction.
   - Label: future stock_live = 0. **It needs a v2 export** (wine_consumption_log and the restaurant_inventory history).
2. **D08: recurring order quantity.**
   - The cron is live for every house, and the quantity is fixed and blind to on-hand.
   - Order-up-to from a forecast is the textbook fix.
   - Kill test: is there a consumer? Yes, the cron. But the production template count is UNKNOWN and the authoring page looks unrouted [C]. Without templates there is no consumer.
3. **D01 + D02: par level and the alert that keys on it.**
   - It is set by hand at defaults of 6 or 3, and drives every low-stock page across all houses.
   - A suggested par from forecast plus safety stock.
   - Needs restaurant_inventory in v2.
4. **D22: promotion take-or-skip.**
   - Live. Worth already multiplies by quantity, and the quantity used is *past*, not *forward*.
   - A forward-demand forecast changes the worth directly, which is a clean decision unit.
   - Needs provider_promotions in v2.
5. **D34: staffing against a covers forecast.**
   - This is the largest dollar pool in any restaurant (labour about 28-30% of revenue, EST), and the only place weather enters a decision.
   - Kill test: **there is no consumer** (slice 9 is unbuilt), and ADR 0111 already gates it at 90 service days against 26 in hand. Ranked for size, but it fails the consumer test today.
6. **D15: dead stock and clearance.**
   - Live, with a fixed 90-day window and "discount to cost after two weeks".
   - A sell-through hazard prior decides when, and how deep.
   - The label (sale events after a markdown) is partly in v1 (inventory_transactions, sales_events).
7. **D19 + D26: fair-price prior (market-delta flag and negotiation target).**
   - One model, two live consumers.
   - The lab's nearest asset: master_wine_library is in v1.
   - Kill tests:
     - no real house stocks wine (§0.2), so the real-house consumer volume is about 0 today;
     - "circular label" if retail_price_avg is both input and target. A held-out source is needed.
8. **D29: basket-lift pairing promotion.**
   - Live hourly, and has no multiplicity control (`find` the first p<0.1 among many pairs).
   - An EB or BH prior is cheap and the label is in v1.
   - The money per call is small (EST), and the real-house transaction volume is tiny.
9. **D23 + D24: buy-timing (below-average price, commodity buy-ahead).**
   - A price-path or pass-through prior.
   - The box is live, but the producer and commodity paths are dark.
   - Needs price_history, which is not exported.
10. **D18: plowhorse repricing, and a demand-aware price as the successor to the killed P1-3.**
    - Needs an elasticity label (menu_price_versions plus demand), which is not exported, and a new ADR (0193:547-548).

Honourable mention: **D14, count cadence.** A shrink-variance prior could direct cycle counts, and the label may be in v1 inventory_transactions (the adjustment type is UNVERIFIED).

### Cross-cutting findings

- **The forecast exists but has no consumer (D06), and the decisions have no forecast (D01-D04, D08, D22).** The highest-value move is wiring, not modelling. The wiring has two parts:
  - feed the D06 forecast and the D27 lead time into D04, D08 and D01;
  - the alpha question is then whether a *better* forecast beats Holt-Winters or SES on the decision cost (A3, same-learner baseline).
- **Export v1 covers almost none of the top 5.**
  - A v2 export is needed, for the founder to run: restaurant_inventory, wine_consumption_log, recurring_orders, provider_promotions, procurement_orders and price_history.
  - Even then, effective N (A7) is about 1 to 2 real houses × their items, and the power rule (A8) will likely return "inconclusive" for house-level effects. Item-level clustering is the only route to N.
- **Real-house wine volume is about zero.** Every wine-specific decision (D09, D13, D19, D26, D33) has almost no real consumer today. The non-wine inventory decisions (D01-D04, D08, D15) do: Meyhouse's 50 rows are mostly non-wine (§0.2).

## Shortcuts taken (§0.5)

- **No parallel fan-out and no adversarial pass.** This subagent had no Workflow tool, so it was a single-thread sweep. The top 10 has not been attacked by an independent pass.
- **apps/mobile was not swept.**
- **The production state of every env switch is UNVERIFIED** (§0.7). So are the production counts for recurring templates, promotions and alerts.
- **Frequencies and costs are estimates (EST) from stated assumptions.** None is measured.
- **One UI surface is UNVERIFIED:** which surface renders `inventory_analytics.reorder_suggested` (D03). The same goes for the velocity source in `useInventoryPage` (D07).
