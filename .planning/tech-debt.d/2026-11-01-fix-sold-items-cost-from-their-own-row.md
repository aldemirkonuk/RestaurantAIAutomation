## `loadSoldItemCost` reads its slices one after another — OPEN — 2026-11-01

Filed from the CI audit of PR #617 at `90b7dadff` (PR comment 6547565625, security note 5), and moved here with the code when #617 was split.

**What is true.** `loadSoldItemCost` reads 150 ids a slice, with two queries a slice (`apps/api-gateway/src/analytics/analytics.service.ts:104`, the loop at `:281`). The two queries in a slice run together, but the slices run one after another. When the active-inventory read fails, every item that sold comes through here, so the route's latency grows with the number of distinct items the house sold in the window. Nothing has measured that count for the largest house.

**What closes it.** One of two things:
- a production measure of the distinct sold-item count, showing the serial reads stay within the route's budget; or
- a bounded fan-out, a few slices at a time, with the same fail-closed rule: any failed slice makes the whole read `null`.
