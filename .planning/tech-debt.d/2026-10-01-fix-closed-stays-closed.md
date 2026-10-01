## Any house member can approve an order and set its price through PATCH orders/:id — OPEN — 2026-10-01

Found by the jobs-and-labels research (ADR 0253; `p4-scratch/takeover/houses-scratch/research-jobs-labels.md` §3.6) and re-read on `origin/main` `4bd11a00e` the same day. Read from code, not reproduced against a running gateway.

**What.**
- `PATCH procurement/orders/:id` carries no `@Roles`; the class has only `JwtAuthGuard` (`apps/api-gateway/src/procurement/procurement.controller.ts:118-119`, `:251-263`). The handler passes the house and the DTO to the service, not the user.
- `updateOrder` refuses only a move to CANCELLED; any other status passes once `assertStatusTransition` finds it legal (`procurement.service.ts:3252` onward).
- PENDING → APPROVED and APPROVAL_NEEDED → APPROVED are legal (`order-transitions.ts:103-115`).
- No database trigger on `procurement_orders` checks who approves (the baseline's three triggers log deliveries, check the inventory's house, and stamp `updated_at`; no later migration adds one, by grep).
- So a staff member can approve an order, and set `finalPrice` / `totalCost` (`dto/procurement.dto.ts`, `UpdateOrderDto`), without the seal or the approval rules. This bypasses ADR 0175 D7 even once D7 is built, because D7's check sits on the seal path, not on PATCH.

**Second hole, same research, not re-read here.** The create-order dedup merge treats APPROVED, APPROVAL_NEEDED and PARTIALLY_RECEIVED as unfinished and can overwrite their quantity and prices (`procurement.service.ts:1088-1150` per the research).

**Why it matters now.** ADR 0253 closes "Place orders" until given. Until these two are closed, giving someone "Place orders" hands out the owner's approval authority.

**Fix (not decided here).** Refuse a status move to APPROVED (and price fields on an approved order) on PATCH, routing approval through the sealed act only; exclude APPROVED and APPROVAL_NEEDED from the merge. Add a `route-access` row and a spec that a staff PATCH to APPROVED is refused. A separate PR, branched from `origin/main`.
