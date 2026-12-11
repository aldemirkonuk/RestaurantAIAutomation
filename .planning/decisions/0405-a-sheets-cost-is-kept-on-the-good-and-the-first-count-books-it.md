# 0405 — A sheet's cost is kept on the good, and the good's first count books it

- **Status:** Proposed (2026-12-03). The session's call under the 2026-11-07 /goal (founder delegated every fork); a lock is the founder's.
- **Date:** 2026-12-03
- **Decider:** executor (r112 onboarding builder, item onboarding-r112-3)
- **Keywords:** sheet import, stated cost, restaurant_inventory, record_stock_count, first count, lot cost, cost_provenance manual, currency
- **Links:** r111/BUILD-onboarding-gap3-r111.md ("Cost is not read" and "Follow-up brief: the sheet's cost"); DD-r111-23; ADR 0016/0020 (the first count states stock); ADR 0078 (a count is a record); ADR 0103 A1 (when a lot cost is final); PR #2790/#2848 (createOnly), #2809/#2810/#2847 (the sheet).

## Context

A house brings its bottle list from a sheet at /house/sheet. The sheet books no stock: the first count states stock (ADR 0016/0020). A cost column could not be kept: the bulk door passes `costPerBottle` only to a lot (`apply_stock_movement`, only when qty > 0), and `restaurant_inventory` had no cost column. So a list that said "Barolo, 750 ml, 18,50" lost the 18,50 and the house's first count booked an uncosted ('estimated', 'provisional') lot.

Invariant: a lot's `unit_cost` is per counted unit, in the house's money (lots carry no currency). Nothing may put a number into a lot in another money, nor book a cost for stock the house did not state it bought at that cost.

## Decision

1. **Kept on the good.** `restaurant_inventory.stated_cost numeric(12,2)` and `stated_cost_currency text`: both or neither, cost > 0, money a 3-letter code (CHECKs). Written only by the bulk door's `createOnly` path, on a good that request creates (`statedCost` on the line). An existing or removed good is left as it is, cost included.
2. **The gateway names the money, the sheet never does.** A bare "18,50" is in the house's money: the gateway stamps `restaurants.currency`, read once per request and only when a createOnly line states a cost. A house with no money stated keeps no cost and the line says `costKept: false`. A failed read is a 503 and nothing is written (the ADR 0372 rule for the par).
3. **Booked once, by the first stock.** `record_stock_count`, under the row lock it already takes, passes the stated cost to `apply_stock_movement` as `p_unit_cost` with provenance `manual` (a person stated it, so the lot is `final` under ADR 0103 A1) only when: the count ADDS stock, the good has no `inventory_transactions` row at all, and `stated_cost_currency` equals the house's money today. Every other count books no cost, as before.
4. **The sheet's number is read strictly** (web, `goodsSheet.readCost`): `^\d+([.,]\d{1,2})?$` or the EU form `^\d{1,3}(\.\d{3})+,\d{1,2}$`, with the house's own code or sign at either end allowed. Anything else (another money, a thousands comma, three decimals, 0, words) is left unset and its row listed. A column named only "price" is not read as cost: on a bottle list it is as often the menu's sell price.

## Rejected

- **A `vendor_price_observations` row** (option b of the brief). Needs a vendor on every line, a new writer and observation semantics; the house's own stated cost is not a vendor's quote.
- **Booking a lot at import** (0 or the sheet's quantity). Stock from a sheet, against ADR 0016/0020.
- **Taking the stated cost on every count surplus.** Found stock is not bought stock; a later surplus at an old sheet price would move weighted cost on a guess.
- **"No lot yet" as the first-stock test.** A good received, drained and counted again has lots at 0 or none; the ledger is the record that it moved before.
- **Converting a stated cost when the house changes its money.** No rate is stated; the cost is left unread instead.
- **The client sending a currency.** A sheet names none; trusting a client-sent code invites a cost in the wrong money.

## Still open / limits

- Minor units: the parser allows two decimals; a JPY house (0 decimals) could keep "1200,50". Not checked against the money's minor units.
- No screen shows or edits `stated_cost` after import.
- `record_stock_count` keeps `EXECUTE` for PUBLIC as before (measured in PGlite, unchanged by this migration).
