## Turns read the till, but GMROI and the margin ratios still read the shelf — OPEN — 2026-11-01

Filed when PR #617 was split. This slice moves turnover and days of stock onto cost of goods from the till (ADR 0298 decision 4). The figures beside them have not moved yet.

**What is true.** `inventoryTurnover` and `daysInventoryOutstanding` divide the till's cost of goods, annualised from the observed span, by inventory value (`apps/api-gateway/src/analytics/analytics.service.ts:842`). They are null under 28 days of POS sales (`:115`). `gmroi`, `grossMargin`, `cogsRatio` and `primeCostRatio` still take inventory value as their cost and the shelf-value proxy as revenue, exactly as before (`:838`, `:857`, `:861`). One summary therefore carries turns read from what sold beside margins read from what is on the shelf.

**What closes it.** The slice that reads revenue from the till moves those four onto the till's revenue and cost of goods, and drops this note.
