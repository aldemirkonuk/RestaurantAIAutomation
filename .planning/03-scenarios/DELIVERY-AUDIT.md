---
type: review
title: Scenario Delivery Audit
status: measured 2026-09-01 — four independent audits over all 17 scenarios; grades are point-in-time
updated: 2026-09-01
links: ["[[SCENARIO-MAP]]", "[[SCENARIO-CONTRACT]]", "[[backtests-charter]]", "[[0048-domain-quant-under-research-math]]", "[[0020-no-fabricated-answers]]", "[[v3.0-TECH-DEBT]]"]
---

# Scenario delivery audit — does the backend actually do this?

> The founder asked, plainly: **is the build complete, is the backend superior, does it
> handle real life?** [[SCENARIO-MAP]] already defined the yardstick — 17 rituals walked
> end to end — so this measures the code against them rather than against an impression.
>
> Four independent audits, one per slice, each required to grade
> **DELIVERED / PARTIAL / STUB / ABSENT** with `file:line` evidence and to hunt one
> named defect pattern. Two of them queried production read-only. Three of my own
> briefing claims were **wrong and were corrected by the auditors** — those corrections
> are kept below, because a brief that cannot be contradicted is not an audit.
>
> *Retire-to-write (CLAUDE.md §4): this absorbs four session audit files that exist
> nowhere else; this is their only durable form. It supersedes no document, but it
> **corrects** specific §3/§9/§10 claims in S04, S06, S09, S13, S15 and S17, each
> named in §4 below — those scenario docs are wrong on the points listed and should be
> amended to match.*

## 1. The one-line answer

**The mathematics is superior. The wiring is not, and the surfaces overstate what is
behind them.** Of 17 scenarios: **1 delivered, ~10 partial, 5 absent-by-design, 1
exemplary.** Almost none of the buy-side has ever executed on real data even once.

This is not a bad codebase. It is a codebase whose *pure functions* were built with
unusual rigour and whose *seams* were never closed — and, more seriously, whose failure
modes are systematically invisible.

## 2. Grades

| Slice | Result |
|---|---|
| **Buy-side spine** (S02 · S03 · S04 · S09 · S14) | **5 PARTIAL, 0 DELIVERED** |
| **Inventory & identity** (S06 · S08 · S10 · S11 · S17) | **1 effectively delivered (S17), 4 PARTIAL** — two break at the *first* product hop |
| **Guest & floor** (S01 · S05 · S07 · S12 · S16) | **5 ABSENT — deliberately.** `PROJECT.md:16,38` and `ROADMAP.md:62-69` both put guests and Floor Checker in P4/held (OD-05, OD-07). A deferral, not a gap |
| **Vendor & digest** (S13 · S15) | **2 PARTIAL** |

**Only 1 of the 17 scenarios' §9 simulation gates actually executes** — S17's.

## 3. What is genuinely superior — say this first, it is true

- **S17 identity is the best artifact in the repo, and it was re-run to confirm:**
  732,874 known-distinct pairs, 12 positives, **0 false merges**; fuzzy@0.85 commits
  212 by comparison. Gated in CI. `check_beverage_identity_parity.py` additionally
  proves the SQL `beverage_identity_key()` is byte-identical to the Python rule.
- **The pure engines are correct.** Invoice matching, credit ledger, `resolveSaleVolume`,
  both stock RPCs (idempotent even under concurrency — the auditor could not construct a
  double-deplete), King safety stock, Wilson EOQ, newsvendor, ridge, cost-basis,
  pricing-agility (which handles endogeneity properly).
- **The falsification culture is real** and is the thing worth protecting: ground truth
  taken free from a fact about the world, error types never summed, rejected alternatives
  scored in the same run, guards that fail closed.

## 4. Where the documents are wrong

These are not gaps; they are the corpus asserting things that are untrue. Each needs its
scenario doc amended.

| Claim | Reality |
|---|---|
| S09 §3/§10: `event_dead_letters` is "wired", sold as Core | **It has no writer.** `dlq.process_pending` drains every 60s; nothing ever fills it. 0 rows |
| S04 §5/§10: `pos_unresolved_lines` is "surfaced" | **No reader anywhere**, including `apps/web`. 39 rows sitting in it |
| S06 §9 / S17 §9: `reimport_roundtrip.py` is a shipped harness | **Does not exist in the repo** |
| ADR-0011 comments: "the 92 production mappings" | **`pos_item_mappings` is empty.** They were deleted; the comments were never updated |
| `advanced-analytics.service.ts:306`: "leadTimeStdev param on /inventory-science" | **That param does not exist** — the controller accepts two |
| Insight surfaces: "573 of 573 reachable", "375 types" | Presence, not sufficiency — see §5 |

## 5. The two measurement lies

**a) 67.4% reachability is a presence test.** `insight-generator.service.ts:334-340` sets
availability with `if (bundle.checks.length) availability.add("checks")` — **one row flips
a whole data source to "available"**. The single tenant scores **386/573 = 67.4%** off 66
simulator checks and *zero* consumption rows. That 67.4% is the number circulating as the
POS-bridge win. It measures that a table is non-empty, not that anything can be computed.
~~Related: `requires goals` = **0 of 573**, so the goals dimension is a mirage in code.~~
**CORRECTED 2026-09-01 by executing it: `requires goals` is 22, not 0.** S15 §3's
"22 goal-pace types" was right and this audit's auditor was wrong. The correction came
from `insight-catalog.reach.spec.ts`, which is the first thing that ever ran these
numbers rather than reading them — and it falsified a claim in the document that
commissioned it, on its first run. The goals mirage may still be real, but it is not
this: 22 types do declare the requirement, so the mirage would have to live in how
`availability` is populated, not in the catalogue.

**b) A guard that passes vacuously.** `eval_guest_merge_policies.py` is well-built and
CI-wired, but all six checks are `count(*)` over empty tables — it **passes because there
is nothing to test**, and it guards `superseded_by`, an operation no code performs. This
repo's own rule is that a guard which cannot check must exit 2, never 0.

> **Worked example — this failure caught the author of this document, four hours after
> writing the paragraph above.** It is recorded here rather than as a footnote because a
> demonstration is a better argument than a principle.
>
> To land two PRs I wrote a merge loop that waited until `gh pr checks` reported **no
> pending checks**, then read the required `CI Complete` result and merged. It failed
> nine times, and I twice diagnosed it wrongly as branch contention before actually
> reading the error. The real cause: on a **freshly pushed head SHA the check-runs do not
> exist yet**, so "zero pending" is satisfied *vacuously* — the loop was reading the
> required check's **absence as success**, then merging against a commit CI had not
> finished. Identical shape to the guard above: `count(*)` over an empty set returns a
> passing number.
>
> A second session independently reported the **same latent bug** in its own pollers,
> which happened to return correct answers because the runs were genuinely complete —
> right answers by luck, not by construction. Two sessions, one defect, one of them paid.
>
> The correct form in both cases is the same and is worth stating as a rule: **assert
> that the thing you are checking EXISTS before you interpret its result.** Wait for the
> named check to be present *and* report success on the actual head SHA; count the rows
> you compared and exit 2 when that count is zero. Absence is not a pass.

## 6. The systemic defect: failure is invisible

Four independent auditors hunting the same pattern found **~29 live instances**. The
pattern: a query fails → the error is discarded → `[]` or `null` is returned → the feature
reads as *"nothing to report"* forever.

**The ~29 was a triaged subset, not the population.** A mechanical sweep of `apps/`,
`services/` and `packages/` (995 first-party `.ts`/`.tsx` files, tests excluded) at
`origin/main` 1f4717cc measured the real denominator:

| | Silent reads (`data` bound, `error` discarded) | Files |
|---|---|---|
| At 1f4717cc, before this work | **215** | 47 |
| Fixed on `fix/swallowed-read-errors-and-guard` | 8 | 5 |
| **Remaining, baselined and non-growing** | **191 of 215** | 42 |

> **120 as of 2026-12-25, on the 2026-12-25 batch (ADR 0443)** (`check_read_errors_not_swallowed.py`: 2427 files scanned, 120 sites, 120 baselined, 0 allowlisted, PASS). The low-stock alert claim now binds its error, so `low-stock-alerts.service.ts::inventory_alert_state::data` is retired; two `toast.service.ts` reads, one in `storage-locations.service.ts` and one in `wines.service.ts` went the same way, and fourteen in accounts, team, schedule and mobile.
>
> **139 as of 2026-12-16, on merge-train `duet/train-nov-early-2` (#897, `fix/invites-keep-their-address`)** (`check_read_errors_not_swallowed.py` on that tree: 2250 files scanned, 139 sites, 139 baselined, 0 allowlisted, PASS). `acceptInviteAsExistingUser`'s actor read binds its error, so `auth.service.ts::users::actor` is retired.

> **140 as of 2026-12-06, on merge-train B6 (`train/06`, head `62a77394f` plus its fix, on `origin/main` `4042b8dcd`)** (`check_read_errors_not_swallowed.py` on that tree: 2211 files scanned, 140 sites, 140 baselined, 0 allowlisted, PASS). The batch moved `document-intake.service.ts` editLine's status re-read into a `Promise.all` array destructure, which the guard's `const {` pattern cannot see, while still dropping its error; the guard read that as the row fixed. The read now binds its error, takes the edit back and refuses in words (`edit-line-order.spec.ts`), so procurement_documents/statusNow is retired because it is fixed. The array-destructure blind spot is still open and also hides `team/schedule.service.ts` getWeek's schedules read. Re-measure before citing.

> **141 as of 2026-12-06, on merge-train B5 (`train/05-mail`) merged with `origin/main` `2382ed1b8` (B4)** (`check_read_errors_not_swallowed.py` on that tree: 2205 files scanned, 141 sites, 141 baselined, 0 allowlisted, PASS). Both sides had retired the same `document-intake.service.ts` procurement_order_items/orderLines row (B5 carries the pre-fix invoices lane), so the merged baseline is main's file byte for byte; the two lines below are each side's own measure before the sync. Re-measure before citing.

> **141 as of 2026-12-05, on merge-train B4 (`train/04-inventory-invoices`) merged with `origin/main` `96d624325`** (`check_read_errors_not_swallowed.py` on that tree: 2139 files scanned, 141 sites, 141 baselined, 0 allowlisted, PASS). The invoices lane made `document-intake.service.ts` procurement_order_items/orderLines bind its error, so that row is retired; the one read the lanes added unbound (`documents.controller.ts` the paper-changes route's restaurants/house read) binds its error at the merge. Re-measure before citing.
>
> Before the sync, on B5: **141 as of 2026-12-05, on merge-train B5 (`train/05-mail`, merged with `origin/main` `96d624325`)** (`check_read_errors_not_swallowed.py` on that tree: 2204 files scanned, 141 sites, 141 baselined, 0 allowlisted, PASS). `document-intake.service.ts` procurement_order_items/orderLines now binds its error (`51ed06624`, the receipts pairing check), so its row is retired; the one read the batch added unbound (`documents.controller.ts` `sealedChanges`, restaurants/house) binds it and answers a 500 in words, pinned by `sealed-changes.spec.ts`. Re-measure before citing.
>
> Before it: **142 as of 2026-12-04, on merge-train B2 (`train/02-menu-drinks`) merged with `origin/main` `a38da2218`** (`check_read_errors_not_swallowed.py` on that tree: 2053 files scanned, 142 sites, 142 baselined, 0 allowlisted, PASS). The menu lanes made four baselined reads bind their error (`menus.service.ts` restaurant_menus/activeMenu, restaurants/data, restaurants/restaurant; `document-intake.service.ts` procurement_documents/seen), so those rows are retired; the two reads the lanes added (`setup-reminder.service.ts` nameOf, `menu-guest-link.service.ts` the house read) bind theirs at the merge. Re-measure before citing.

> **146 as of 2026-11-07, on #801 (`fix/inventory-par-zero-stays-zero`)** (`check_read_errors_not_swallowed.py` on that tree: 1749 files scanned, 146 sites, 146 baselined, 0 allowlisted, PASS). `fetchLotRollup` and `fetchLocationBreakdown` in `inventory.service.ts` now read their views through `readViewWhole` (`apps/api-gateway/src/inventory/read-view-whole.ts`), which pages to the end, binds each page's error and throws, so `inventory_lot_rollup/data` and `inventory_location_breakdown/data` are retired. Re-measure before citing.

> **146 as of 2026-11-07, on #827**: the rollup and breakdown reads throw on error (header `total_sites` left at 148). Re-measure before citing.

> **148 as of 2026-10-08, on #661 (`fix/a-guessed-order-does-not-link-the-paper`, head `64a7e6758` plus the read-error fix)** [LABEL CORRECTED 2026-10-08: the read-error fix is `6e4f23a6d`. Re-measured at `0d88b070b`: 1720 files scanned, 148 sites, 148 baselined, 0 allowlisted, PASS. Re-measured again at the merge of origin/main `8b22448dc` (#579, whose own entry follows this one): 1722 files scanned, 148 sites, 148 baselined, 0 allowlisted, PASS. Re-measured again at the merge of origin/main `c587469bf` (`769123b2f`, 2026-10-09): 1725 files scanned, 148 sites, 148 baselined, 0 allowlisted, PASS.] (`check_read_errors_not_swallowed.py` on that tree: 1717 files scanned, 148 sites, 148 baselined, 0 allowlisted, PASS). `handleInboundEmail`'s step-2 thread-origin read (renamed `outbound` → `thread` on that branch) now binds its error: a failed read is logged, the 2b open-order fallback does not run, and the reply is stored with no order and marked `email_headers.order_match: "thread_read_failed"`, which retires `rabbitmq-bridge.service.ts` procurement_conversations/outbound. The 149 it lowers from was recorded in the baseline's `_comment` on 2026-10-03 (ADR 0290) with no line here. Re-measure before citing.

> **149 as of 2026-10-01, on `fix/review-dashboard` merged onto `origin/main` `5a330a88e`** (`check_read_errors_not_swallowed.py` on that tree: 1706 files scanned, 149 sites, 149 baselined, 0 allowlisted): the dashboard walk-through (DASH-W6, ADR 0257) retires `dashboard.service.ts` calendar_events/events and procurement_orders/orders — the calendar's two reads now fail the call when refused, so that file leaves the baseline. Re-measure before citing.

> **151 as of 2026-09-28, on `feat/cutover-manifest-trial` (origin/main `c8bbf95de` + #487 `d3bfacb82` + the ADR 0149 trial cutover)** (`check_read_errors_not_swallowed.py` on that tree: 1698 files scanned, 151 sites, 151 baselined, 0 allowlisted). The legacy `/reports` page's `SeatingDensityPanel.tsx` (a detector false match) is deleted with its manifest group; the baseline had also drifted, recording 159 while its rows summed to 152 on the pre-cutover tree. Holds only if the founder approves group `reports` ([cutover manifest](../07-reference/deploy/CUTOVER-MANIFEST-2026-09-28.md)). Re-measure before citing.

> **159 as of 2026-09-27, on #440 (`fix/team-pay-defects`) merged onto `origin/main` 4b2a8e389 (#438)** (`check_read_errors_not_swallowed.py` on that tree: 1789 files scanned, 159 sites, 159 baselined, 0 allowlisted): #438 retired `calendar.service.ts` calendar_recurrence_rules/rules and ADR 0215 retires `schedule.service.ts` team_members/m. Re-measure before citing.

> **160 as of 2026-09-27, on #440 (`fix/team-pay-defects`) merged onto `origin/main` ef8ecdf30** (`check_read_errors_not_swallowed.py` on that tree: 1774 files scanned, 160 sites, 160 baselined, 0 allowlisted): one below the 161 main carried at that merge (its line below); the 166 line below it was measured on an older base. Re-measure before citing.

> **166 as of 2026-09-25, on #440 (`fix/team-pay-defects`) merged onto `origin/main` 4e7c5b5a6 (#412)** (`check_read_errors_not_swallowed.py` on that tree: 1656 files scanned, 166 sites, 166 baselined, 0 allowlisted). Both 167 lines below counted from 168: #412 retired `providers.service.ts` providers/existingProvider and ADR 0215 retires `schedule.service.ts` team_members/m. Re-measure before citing.

> **154 as of 2026-09-27, on #436 (`feat/finish-action-integrity`) merged up to main ef8ecdf30 (#435)** (`check_read_errors_not_swallowed.py` on that tree: 1823 files scanned, 154 sites, 154 baselined, 0 allowlisted, PASS). The branch's 155 below and main's held-queue retirement (the 161 line below) together. Re-measure before citing.

> **155 as of 2026-09-26, on #436 after the W7-team commit** (`check_read_errors_not_swallowed.py`: 1721 files scanned, 155 sites, 155 baselined, 0 allowlisted, PASS). Three retired in `apps/api-gateway/src/team/`: `team.service.ts` `coverage_templates/data` (the rule list read), `performance.service.ts` `team_members/valid` (the sales-batch roster read) and `server_sales/rows` (the performance read) — each now throws instead of reading as empty (ADR 0088 amendment, 2026-09-26).

> **158 as of 2026-09-26, on #436 (`feat/finish-action-integrity`) merged up to main 387475342 (#471)** (`check_read_errors_not_swallowed.py` on that tree: 1721 files scanned, 158 sites, 158 baselined, 0 allowlisted, PASS). Supersedes the two 163 lines below for this branch; re-measure before citing.

> **163 as of 2026-09-25, on #436 (`feat/finish-action-integrity`) merged up to main 4e7c5b5a6** (`check_read_errors_not_swallowed.py` on that tree: 1703 files scanned, 163 sites, 163 baselined, 0 allowlisted, PASS). The branch's round-3/round-4 strict reads and main's retirements together; the two `r5/E` notes below are that branch's own, pre-merge. Re-measure before citing.

> **160 as of 2026-09-27, on #438 (`fix/ical-token-minted-on-act`) merged onto `origin/main` ef8ecdf30** (`check_read_errors_not_swallowed.py` on that tree: 1777 files scanned, 160 sites, 160 baselined, 0 allowlisted). Main's 161 real rows less `calendar.service.ts` calendar_recurrence_rules/rules (ADR 0111). The baseline's `total_sites` now reads 160, the real row sum; main's file said 163 while its rows summed to 161. Re-measure before citing.

> **167 as of 2026-09-25, on #438 (`fix/ical-token-minted-on-act`) merged onto `origin/main` 059169a5** (`check_read_errors_not_swallowed.py` on that tree: 1661 files scanned, 167 sites, 167 baselined, 0 allowlisted). ADR 0111 retires `calendar.service.ts` calendar_recurrence_rules/rules. Re-measure before citing.

> **161 as of 2026-09-26, on `feat/notifications-held-low-stock` (from main `387475342`)** (`check_read_errors_not_swallowed.py` on that tree: 161 sites, 161 baselined, 0 allowlisted): `low-stock-alerts.service.ts` `notification_preferences/data` retired — the low-stock preferences read now binds its error and throws, so the held queue can report "not known" instead of the 12:00 defaults (the senders still fall back to the defaults). Re-measure before citing.

> **162 as of 2026-09-25, on `fix/sessions-follow-membership-r6` after merging main `4e7c5b5a6` (#412)** (`check_read_errors_not_swallowed.py` on that tree: 162 sites, 162 baselined, 0 allowlisted): the two lines below, combined — ADR 0164's five retirements and #412's one. Re-measure before citing.

> **163 as of 2026-09-25, on `fix/sessions-follow-membership-r6`** (`check_read_errors_not_swallowed.py` on that tree: 163 sites, 163 baselined, 0 allowlisted). ADR 0164 retired five: `switchRestaurant` lost its organisation fallback (`organization_members/orgMemberships`, `restaurants/ownRestaurant`) and its own access read (`user_restaurant_access/uraAccess`); `generateTokens` binds its membership read's error and answers 503 (`user_restaurant_access/membership`); `createLocation` drops one `organizations/ownedOrg` read (2 -> 1). Re-measure before citing.

> **167 as of 2026-09-25, on #412 merged up to main e754b3a27 (#416)** (`check_read_errors_not_swallowed.py` on `fix/provider-subresources-house-scoped`: `providers.service.ts` `providers/existingProvider` actual=0 — `softDeleteProvider` now reads through `getProvider`, which throws on a failed read; retired, rows sum to 167). Re-measure before citing.

> **167 as of 2026-09-25, on #440 (`fix/team-pay-defects`) merged onto `origin/main` 059169a5** (`check_read_errors_not_swallowed.py` on that tree: 1656 files scanned, 167 sites, 167 baselined, 0 allowlisted). ADR 0215 retires `schedule.service.ts` team_members/m. Re-measure before citing.

> **168 as of 2026-09-23, on #455 after #414** (`check_read_errors_not_swallowed.py` on `feat/arrival-first-proof`: `auth.service.ts` `users/existing` actual=0 after account-only signup; retired, rows sum to 168). Re-measure before citing.

> **170 as of 2026-09-23, on #434 after #430** (`check_read_errors_not_swallowed.py` on `serial-pr434-after-430`: two already-fixed baseline rows retired — `integrations-oauth.service.ts` `integration_oauth_connections/data` and `inventory.service.ts` `inventory_analytics/data`). Re-measure before citing.

> **176 as of 2026-09-21, on `feat/shell-counter`** (`check_read_errors_not_swallowed.py` on that tree: 1545 files scanned, 176 sites, 176 baselined, 0 allowlisted). `ReceivingService.listUnverified` now binds and throws its `procurement_orders` read error instead of letting a failed read wave every closed order through the COMPLETED/CANCELLED filter, which retires receiving.service.ts procurement_orders/orders; the house counter (sketch 119 D) reads that register. Branches merge in any order, so re-measure before citing.

> **176 as of 2026-09-21, on `fix/team-pay-defects`** (`check_read_errors_not_swallowed.py` on that tree: 1529 files scanned, 176 sites, 176 baselined, 0 allowlisted). ADR 0215: `ScheduleService.laborCost`'s wage read (team_members/m) now binds its error and refuses, because a failed read priced a shift as having no wage on file. The baseline's `total_sites` said 188 while its rows summed to 177 on `origin/main` 9cfc4e96d; it now says 176. Branches merge in any order, so re-measure before citing.

> **173 as of 2026-09-21, on `r5/E` round 3** (`check_read_errors_not_swallowed.py` on that tree: 1572 files scanned, 173 sites, 173 baselined, 0 allowlisted). `markDelivered`'s item read (restaurant_inventory/currentStock) is now one strict read that binds its error: a failed or missing item row refuses the booking and puts the order back (founder, 2026-09-21, ADR 0192 amendment), where it used to read as zero shadow stock and book nothing. Its "was this order booked before" read (inventory_events/existingEvent) binds its error too and refuses the same way. The tree this round started from already measured 175 (the 176 -> 175 step predates this round and was not traced here); re-measure before citing.

> **176 as of 2026-09-21, on `r5/E`** (`check_read_errors_not_swallowed.py` on that tree: 1524 files scanned, 176 sites, 176 baselined, 0 allowlisted). The two-step role read in `organizations.service.ts` (user_restaurant_access/access and one users/user) was lifted into `readRestaurantRole` for the vendor-send authority (ADR 0175 D10, 2026-09-21) and now binds both errors. **Not fixed, stated:** its `strict: false` mode, which `resolveRestaurantRole` keeps for its existing callers, still returns `null` on a failed read — the documented historical behaviour; only the vendor-send gate reads it strictly. Re-measure before citing.

> **176 as of 2026-09-21, on `fix/ical-token-minted-on-act`** (`check_read_errors_not_swallowed.py` on that tree: 1533 files scanned, 176 sites, 176 baselined, 0 allowlisted). The iCal feed moved from `CalendarService.getICalFeed` into `CalendarLinksService` (personal calendar links, ADR 0111 review trail), whose recurrence-rule read binds its error and answers 503; that retires `calendar.service.ts` calendar_recurrence_rules/rules. Branches merge in any order, so re-measure before citing.

> **182 as of 2026-09-18, on `fix/invite-role-ceiling`** (`check_read_errors_not_swallowed.py`: 1488 files scanned, 182 sites, 182 baselined, 0 allowlisted). `generateInvite` now answers 503 on a failed role read instead of reading it as "no row", which retires `auth.service.ts` user_restaurant_access/userAccess. Its `users`-row read now binds its error and answers 503 too, which retires one users/user (ADR 0162). **[Corrected 2026-09-18, PR #393's third round: this line said the `users`-row read was deleted outright. The third round restored it, capped by ADR 0162, with its error read; the count stays 182, re-measured by `check_read_errors_not_swallowed.py` on the round-3 tree: 1488 files, 182 sites, 182 baselined.]** The fourth round's `updateMemberRole` reads bind their errors; re-measured on that tree: 1488 files, 182 sites, 182 baselined. Re-measure before citing. **[Sixth round, 2026-09-18: 178. `removeMember`'s two target reads (user_restaurant_access/targetAccess, users/targetUser) and `TeamService.deleteMember`'s roster and access reads (team_members/member, and one of team.service.ts's four user_restaurant_access/access) now bind their errors and refuse on a failed read. Re-measured on the round-6 tree: 1489 files, 178 sites, 178 baselined, 0 allowlisted.]**

> **184 as of 2026-09-18, on `fix/register-names-no-house`** (`check_read_errors_not_swallowed.py` on that tree: 1487 files scanned, 184 sites, 184 baselined, 0 allowlisted). Closing `POST /auth/register` deleted `AuthService.register`, and with it one of the two `auth.service.ts` users/existingUser sites. Branches merge in any order, so re-measure before citing.

> **183 as of 2026-09-17, on the ADR 0149 #19 relay lane** (`check_read_errors_not_swallowed.py` on that tree: 1468 files scanned, 183 sites, 183 baselined, 0 allowlisted; it read 185 baselined before the change). Two rows retired: `organizations.service.ts` user_restaurant_access/access and one of users/user — the role lookup now binds both errors, and `readRestaurantRole` throws on them so the mail relay answers 503 rather than "no role". `resolveRestaurantRole`'s answer is unchanged. Re-measure before citing, as below.
>
> **Re-measured 2026-09-18, on this tree, after the fast-forward onto `origin/main` (cb756083e):** the `origin/main` entries above (182/178 and 184) and this lane's own 183 are each real, dated measurements of DIFFERENT trees, not competing counts of the same one — branches merge in any order and every fix here retires different rows, so none of them supersedes another. `check_read_errors_not_swallowed.py` was not re-run against the merged tree as part of this pass (no read-error site was touched); the next session that changes one should measure fresh rather than cite any figure above.
>
> **184 as of 2026-09-16, on the public-pages adoption tree (Codex lane C, base `60ed83a7`)** (`check_read_errors_not_swallowed.py` on that tree: 1465 files scanned, 184 sites, 184 baselined, 0 allowlisted). One row retired: `vendor-portal.service.ts` vendor_portal_listings/listings (a failed listings read now raises 503 instead of publishing an empty catalogue). The baseline file's `total_sites`/`total_files` header fields were already stale on `60ed83a7` (189/42 against 185 rows) and were not rewritten here. Re-measure before citing.
>
> **186 as of 2026-09-12, on `fix/page-endpoints-tenant-faults`** (`check_read_errors_not_swallowed.py` on that tree: 1449 files scanned, 186 sites, 186 baselined, 0 allowlisted). ADR 0147 retired four rows: `organizations.service.ts` restaurants/r and one of users/user (the branches read now throws), and `prospects.service.ts` providers/existing and providers/raced (promote no longer treats a failed read as empty). The figure below was measured on another tree and branches merge in any order, so re-measure before citing either.
>
> **192 as of 2026-09-12** (`check_read_errors_not_swallowed.py` on this tree:

> **191 as of 2026-09-12, second measurement** (`check_read_errors_not_swallowed.py`
> on this tree: 1062 files scanned, 191 sites, 191 baselined, 0 allowlisted).
> ADR 0141 lowered one — `procurement.service.ts`'s `restaurant_inventory::inv`
> from 2 to 1. `releaseOrderShadowStock` read the on-order balance scoped to the
> restaurant and tested only `if (inv)`, so a FAILED read meant "no row", which
> meant "release nothing", which read on the way out as a successful release of
> zero. It fails closed on the write either way; what it did not do was say so.
> Lowered rather than removed, because the file's other `inv` binding is
> untouched.
>
> **192 as of 2026-09-12** (`check_read_errors_not_swallowed.py` on that tree:
> 1061 files scanned, 192 sites, 192 baselined, 0 allowlisted). ADR 0139 removed
> one — `auth.service.ts`'s `users::legacy`, the read inside
> `unlinkOAuthProvider` that fetched `oauth_provider` in order to decide whether
> to replace it. The whole read is gone: the legacy pair is now recomputed from
> the rows in `user_oauth_accounts`, which is what it should have derived from
> all along. Row removed rather than lowered, per the shrink-only rule.
>
> **193 as of 2026-09-04** (`check_read_errors_not_swallowed.py`: 1039 files
> scanned, 193 sites, 193 baselined, 0 allowlisted). ADR 0104 slice 2 removed one
> — `documents.controller.ts`'s `vendor-attachments::signed`, whose `catch {}`
> made "no file was stored" and "the file exists and could not be signed" the
> same answer; the shared `signOriginal` now returns the reason with the null.
> The baseline row was removed rather than lowered, per the shrink-only rule.

> Was 207 across 44 files at adoption. Concurrent sessions fixed 4 of them
> (`scheduled-tasks`/`procurement_orders`, `procurement`/`calendar_events` ×2,
> `recurring-orders`/`calendar_events`) while this branch waited to merge, and
> the guard **failed the build** until the baseline was lowered to match — the
> ratchet working in the good direction. In the same run it caught **2 new**
> swallowed reads that had just landed on `main`
> (`scheduled-tasks.service.ts:434`, `receiving.service.ts:312`); both were
> fixed rather than baselined, per the rule that the baseline only shrinks.
>
> Merging `origin/main` into this branch (PR #246, 2026-09-02) moved the count
> again in both directions: main's #241 rewrote all 7 `scheduled-tasks.service.ts`
> reads through `readRows()`/`interpretRead()`, retiring 6 baseline rows on that
> file (`calendar_events`, `custom_reminders`, `notification_preferences`,
> `procurement_orders` ×2, `providers`) — the ratchet's good direction, caught by
> the ratchet failing the build until removed. The same merge brought in main's
> `procurement.service.ts:902` (`procurement_order_items`, PR #240) and
> `SeatingDensityPanel.tsx:121` (a non-supabase `apiClient.get` swallowed-error
> site, `?::body`, matched only because a missing-semicolon statement absorbs
> `Array.from(` two ASI-joined statements down) — pre-existing debt from main
> that predates this branch's baseline capture, not new code from this branch.
> Both added to the baseline rather than fixed, since fixing them was out of
> this PR's scope; the `SeatingDensityPanel.tsx` false trigger is a known
> detector limitation (ASI/missing-semicolon statement boundaries), separate
> from the comment-stripping fix landed in the same PR.
>
> **199 → 195 (2026-09-02, after PR #246 merged.)** PR #256 (ADR 0088, `/team`)
> retired four rows — `schedule.service.ts::shifts`, and `team.service.ts` on
> `swap_requests`, `team_certifications` and `time_off_requests` — and lowered
> the baseline with them, but did not update this table. The number
> above is re-derived from `scripts/read_error_baseline.json`
> (`total_sites: 195`, `total_files: 43`); the guard is the authority and this
> row follows it, never the other way round. **Superseded three times: the table
> now reads 191** — see the two 2026-09-12 notes and the 2026-09-04 one above;
> the guard on this tree measures 191.

Plus **37** further sites that bind `data`, discard `error`, and immediately refuse on a
falsy value (`if (!x) throw NotFoundException`). Those report a failed read as a *missing
row* — a 404 for a 503. Wrong, but not silent, and deliberately out of scope: see
[ADR 0067](../decisions/0067-a-failed-read-is-never-an-empty-one.md) §Consequences.

> **2026-09-05, measured, not carried over.** `python3
> scripts/check_read_errors_not_swallowed.py` on `feat/mudavym-design-p4` prints
> **193 found / 193 baselined / 0 allowlisted** — the ratchet has moved on from
> the 199 below and this line is the current number. Four sites that landed on
> this branch the same day were FIXED rather than baselined (the baseline only
> shrinks): `procurement.service.ts` own-paper dedup probe,
> `approval-thresholds.service.ts` and `vendor-terms.service.ts` actor-name
> lookups, `vendor-terms.service.ts` `readStatedOne` before-state. In the same
> run the guard failed on a baseline row that no longer described the tree —
> `team.service.ts::users::users` had been fixed from 2 sites to 1 by a
> concurrent session — and the row was lowered to match.
>
> **2026-09-05, later the same day (ADR 0125).** **191 found / 191 baselined / 0
> allowlisted**, my own run of the same command on the same branch. One more row
> was RETIRED rather than lowered: `procurement.service.ts::procurement_orders::
> preCancelRow` — `cancelOrder`'s pre-cancel status read, whose `{ data }`-only
> destructure meant an unreadable order looked exactly like one in no reserved
> state. It is now `assertStatusTransition`, which refuses on `error` in words
> and 404s on a missing row, so there is no swallowed read left to baseline.
> Noted while retiring it: the file's stored `total_sites` said 195 where the
> rows summed to 192, so it was already three stale before this change; both
> totals are now RECOMPUTED from the rows rather than decremented, which is why
> 192 − 1 reads as 191.

> **188 as of 2026-09-18, cellar fix pass** (`check_read_errors_not_swallowed.py`
> on `wt-pg-cellar`: 1488 files scanned, 184 sites, 184 baselined, 0
> allowlisted). ADR 0160 sec110 item 3(c): `inventory.service.ts`'s
> `fetchAnalytics` now checks `error` on the `inventory_analytics` read and
> reports `analyticsReadable: false` to callers instead of silently returning
> an empty map, so `inventory.service.ts::inventory_analytics::data` drops
> 189 → 188. Measured on this branch, not `main` — re-measure before citing.

> **175 as of 2026-09-21, the cellar lane's merge of `origin/main` (ADR 0193 round 2)**
> (`check_read_errors_not_swallowed.py` on `wt-r5-cellar`, staged tree: 1545 files
> scanned, 175 sites, 175 baselined, 0 allowlisted). Main's own retirements and this
> lane's `inventory_analytics` fix together left the rows summing to 176 (the stored
> total had drifted to 188 against rows summing to 177 before the merge; it is now
> recomputed from the rows). Menu versions then deleted `upsertMenu`, whose
> `restaurant_menus` read was unchecked: `menus.service.ts::restaurant_menus::existing`
> is retired, 176 → 175. Re-measure before citing.

> **174 as of 2026-09-21, the cellar lane's last-call review (ADR 0193)**
> (`check_read_errors_not_swallowed.py` on `wt-r5-cellar`, working tree: 1545 files
> scanned, 174 sites, 174 baselined, 0 allowlisted). Make-current decides the
> blank-price flag from `addToInventory`'s `restaurant_inventory` read, which
> discarded its error: a failed read tried a duplicate row, counted the line
> "not_linked" and flagged nothing. It now binds the error and reports the line
> failed, so `menus.service.ts::restaurant_inventory::existing` is retired,
> 175 → 174. Re-measure before citing.

The 189 are recorded in `scripts/read_error_baseline.json` and held by
`scripts/check_read_errors_not_swallowed.py`, a blocking CI job. A site outside the
baseline fails the build, and a baseline row the tree no longer contains **also** fails it
— so the number above can only shrink, and it cannot rot in prose the way the "~29" did.
Re-measure with `python3 scripts/check_read_errors_not_swallowed.py`; the header line
prints found / baselined / allowlisted.

**Worse than silence — these read as good news or as success:**

| Site | What it does | State |
|---|---|---|
| `providers.service.ts:116-130` | The 409 dedup guard discards `error`, and `maybeSingle()` returns `null` for both "no rows" and "query failed" — so it **fails open and inserts the duplicate**. Exactly what S13's §9 gate exists to prevent | **Fixed**, merged |
| `pos-hub.service.ts:1069-1077` | `loadTables` fails → every check gets `table_id: null` **while the ingest reports success** | **Fixed**, merged |
| `pos-hub.service.ts:950-964` | Upserts `wine_consumption_log` **with no error check at all**; the wrapping `try/catch` is inert because supabase-js resolves rather than throws. The entire "we fixed the demand series" claim rests on a write whose failure is invisible | **Fixed**, merged |
| `vendor-catalogue.service.ts:75-95` | On error runs a silently **different** query that drops every filter — returns **wrong** results, not empty ones. Its stated hypothesis (a missing `listing_tier` column) was also false: the column has existed since `20260807001652_vendor_listing_tier.sql` | **Fixed** — 503 |
| `performance.service.ts:134-144` | Failed benchmark → `percentile([])` → **peer median 0**, so every restaurant renders above average | **Fixed** — median/band null, em dash |
| `pos-hub.service.ts:1098-1128` | "Is my connection live?" returns `0 checks, 0 sources` on query failure | **Fixed** — `unavailable: true` |
| `insight-scheduler.service.ts:58-62` | A failed `restaurants` query silently no-ops the **entire weekly digest for every tenant** | **Fixed** — throws |
| `analytics.service.ts` (`loadInventory`, `loadDeliveredOrders`) | The sibling of `advanced-analytics.service.ts`, same directory and same tables, never hardened; its `allSettled` loaders turn both a rejection and an `{ error }` into an empty inventory | **Fixed** — `logQueryFailure` |
| `receiving.service.ts:321-346` | The manager's money-recovery queue reads `totalAtRisk: 0` forever | **Open** — file owned by PRs #226/#228/#229 |

The correct pattern already exists in-repo (`insight-generator.service.ts:305-315`, and
`advanced-analytics.service.ts:150` `logQueryFailure`) — its sibling `analytics.service.ts`
now follows it too.

## 7. Real-life robustness, where it was tested

- **`AutoPilotAgent` is `IS_STUB` and refused at boot** — S02 §7's reorder/par proposals
  depend on it. The sense→act seam is open.
- **Toast → orchestrator 404s on seven call sites** (`toast.service.ts:697,743,793,849,882,909,929`);
  the orchestrator registers no `/api/v1/toast` router. Five sit behind `mockMode`, which
  **defaults true**, and two return **fabricated mock data** on failure.
- **Cross-runtime envelope mismatch is live**: NestJS publishes flat, Python reads
  `message["payload"]` and bails — so **every manual stock override is consumed, acked and
  dropped**.
- **Close-before-open nulls `closed_at`** with no guard and no test — S09 §3 called it
  "not proven safe"; it is unsafe by construction.
- **S10 "degrades honestly" is defeated**: `holtWintersAdditive` does return null under two
  cycles, but `toDailySeries` zero-fills to exactly 120 points, so the caller can never
  produce a short series. A restaurant with three sales in four months gets a full curve
  and a MASE score.
- **Three disagreeing reorder-point implementations ship simultaneously** — the
  `inventory_analytics` view (`ceil(velocity × 10)`), the engine (King), and a third in the
  insight generator. No ADR reconciles them.
- **S11 waste is unrecoverable, not merely unbuilt.** The one live waste path has **zero
  callers**; operators use spot count, which writes `reconciliation` with the free-text
  reason `"Spot count"`. And because FIFO depletion `DELETE`s lots, waste cost for a
  fully-depleted lot is permanently unreconstructable.
- **S08's ground truth is unwritable**: nothing ever writes the `invoice` tier of
  `vendor_price_observations`. The receiving flow holds the real price and never feeds the
  ladder.

## 8. What production actually contains

Two auditors queried it read-only. This is the context for every grade above.

`pos_item_mappings` **0** · `pour_events` **0** · `wine_consumption_log` **0** ·
`inventory_transactions` with `source='pos'` **0** · `procurement_documents` **0** ·
`procurement_receipt_events` **0** · `procurement_credits` **0** · `price_history` **0** ·
`prediction_outcomes` **0** · `procurement_orders` **2** (none delivered) ·
`pos_checks` **66**, one restaurant, 22 days, all `generic_webhook`.

**S02 and S03 have never executed once. S04's stock half has never executed once.** The
break is a single identifiable hop: the mapping table is empty, so every wine line fails
closed into `pos_unresolved_lines` — which nothing reads.

`prediction_outcomes` has no live writer: its only writer lives in `services/self-evolution`,
which has **no Dockerfile and no railway.toml** and is undeployed.

## 9. Corrections to my own brief, kept on purpose

- `covers` / `table_id` / `server_name` are **66 of 66 populated** across 22 days, not
  "0 of 47" — a hand-seeded P3 fixture, not the committed simulator. `covers` also has more
  readers than I claimed, and table-performance → `SeatingDensityPanel` is genuinely
  **DELIVERED**.
- The `yield_factor ≤ 1` constraint is **correct**, not a defect (purchase/trim yield is
  ≤1 by definition; cooking gain is a different quantity with no column).
- **A test I shipped today is blind to a bug I filed today**: `order-schema-drift.spec.ts`
  fixtures use lowercase `"delivered"` while the product writes `"DELIVERED"`
  (`procurement.dto.ts:22`), so the vendor scorecard is structurally zero and my regression
  test passes anyway. The case fork itself is unresolved — normalise the data or match
  case-insensitively — and needs production evidence.

## 10. What this makes buildable now

Per [[0048-domain-quant-under-research-math]] Lane A and [[backtests-charter]], whose
evidence section still reads *"Nothing exists. No harness, no backtest, no replay."*

**Step one, and it needs no database:** an `insight-catalog.reach.spec.ts` asserting S15
§9's exact baselines (38 / 144 / 573). It runs in CI today, moves `bt.scenario_coverage_pct`
off zero, and books the first `bt.claim_falsification_rate` entry from a *run* rather than
an argument.

**Three traps any harness must design around, all verified in source:**
1. ~~The existing "backtest" scores an in-sample fit — `fitted[i]` is pushed *after* the
   state absorbs `series[i]`, and `mase()` uses the same series as actual *and*
   denominator.~~ **CLOSED 2026-09-02 by PR #247 / [ADR 0064](../decisions/0064-a-fitted-value-is-a-prediction-not-a-memory.md).**
   `fitted[i]` is now the one-step-ahead prediction pushed *before* the update in all
   three smoothers, each reports its own `warmup`, and `mase()` takes a `from` bound so
   numerator and denominator score the same window
   (`engine/forecasting.ts:150-166, 308-325`; `analytics.service.ts:821-867`). The
   answer stands as the *harness's* obligation regardless: physical truncation plus a
   **leak probe** — perturb the future, assert the fitted prefix is bit-identical. That
   probe now exists at `engine/forecasting.spec.ts` ("no model leaks series[k] into
   fitted[k]") and fails against the pre-fix engine.
2. **Regression to the mean.** The architecture flags outliers, acts on outliers, measures
   outliers — so *random* recommendations report a win. `rolloutBucket()` already splits
   users deterministically and `countEvents` has no bucket parameter, so the control arm
   **exists and is discarded**. Answer: difference-in-differences.
3. **Never select on MASE/MAPE** — minimised by the conditional median, which for
   intermittent demand is zero. Use RMSSE and pinball loss at the shipped τ.

**Constraint worth knowing early:** SimPOS **cannot manufacture history** — it stamps
`opened_at`/`closed_at` at wall-clock now, so it yields a live stream, never a backdated
corpus. Any replay needs rows inserted directly.
