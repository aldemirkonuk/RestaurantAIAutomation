# Next-bracket proposals (2026-12-11) — PROPOSALS ONLY, nothing merged

UI groups first (each needs a visual before you approve), then behaviour, then no-change. Merge order and migration renumbering are not decided here.

## [UI] feat/r58 + r61 + r71 + r73 design-system wave (Nov 18-19) — 10 PRs (#1816, #1819, #1822, #1825, #1830, #1835, #1853, #1876, #1895, #1899)
- Bucket: POSITIVE_NEXT_BRACKET; judge: DOWNGRADE
- What changes: Charcoal dark ground with focus ring and motion tokens, first paint is the house frame and a no-restaurant flash is removed, staff home with three actions and bottles running low, two-line bottle card opening in a bottom sheet on phones, shared EmptyState with line art, 11px minimum type guarded by a codemod, one sans with metric-matched fallbacks and tabular figures, signed-in 404 and story hero caption fixes.
- Judge: These are design-critic outputs. Memory says HIGH design items go to drafts for an Opus selector to approve or delete. The 'charcoal dark ground' and 'one sans' items are look decisions of the same kind as the NEEDS_FOUNDER redesign group, not plain fixes. #1833 (motion primitives) is merged, so part of this has landed. Each needs a check for overlap with main and a selector verdict before it is treated as merge-ready.

## [UI] fix/r113-*, fix/r114-*, perf/r113-cocktail-chunk (current-round drafts, up to date with main) — 19 PRs (#3040, #2991, #3006, #3039, #3057, #3083, #3023, #3015, #2993, #2994, #3075, #3143…)
- Bucket: POSITIVE_NEXT_BRACKET; judge: CONFIRM
- What changes: Small, user-visible fixes: a deposit line stops counting as goods in purchases; a drink with no till button reads 'Not counted' instead of 0; 'Days of cover' says 'Not counted yet' when no lot holds stock; a mixed house says 'goods' and keeps its count sheet in each good's units; batch pour in ml fits the bottle as printed; Plan prep says 'serves' instead of 'pieces'; Copy link becomes a phone-sized tap target and 'Give to...' gets a Cancel; the No-answer reminders list waits for its read; the Link-them sheet speaks in the house's words; linking a till button to a good becomes an owner/manager write; an average check with no priced check reads 'not known' instead of 0; net sales read 'not known' when no till line names a stocked item; the scrim does no animation under reduced motion; the cocktail register loads only on /cocktails; POS status counts every check, not the first 1000.
- Judge: This is the strongest positive group: based on main, 0 behind, CLEAN and green. They still go through the round's batch review and audit gate (memory: build the whole software, then batch review), not a bulk merge. The r114 members (#3143, #3115, #3111, #3116, #3146, #3137) are from the live round. One ruling is buried here: linking a till button to a good becomes an owner/manager-only write.

## [UI] fix/*-money-in-its-currency, locale and country money (2026-11-12/13 drafts) — 8 PRs (#1364, #1303, #1298, #1193, #1195, #1158, #1153, #1192)
- Bucket: POSITIVE_NEXT_BRACKET; judge: CONFIRM
- What changes: Amounts show in the house's own currency and locale on orders, notifications, mobile invoices, the till day and receiving; the 72 of 194 countries with no currency in the get-started picker now get one (a Senegal or Bahamas house no longer opens with no currency).
- Judge: There is real value for the non-USD houses (Antalya). #1303 and #1193 have partly landed, so each needs a rebase to its remainder. #1153 is the base of the receipts chain (#1154 and others).

## [UI] fix/r58-d-front-* (404 and 429, one auth look, landing first paint) — 3 PRs (#1838, #1839, #1840)
- Bucket: POSITIVE_NEXT_BRACKET; judge: CONFIRM
- What changes: One /auth/me read per session with a calm 'One moment, setting up your house' instead of a logout on a 429; a branded not-found page; Login and Register drop the old-look fork and the wordmark arrives whole with a 280 ms fade; the landing headline is visible at first paint and 'See it work' opens /l/day/.
- Judge: Positive, but it belongs in the same auth sequence as the session and sec-* groups. #1839 overlaps #691, which is waiting on the founder.

## [UI] fix/landing-remove-location — 1 PRs (#732)
- Bucket: POSITIVE_NEXT_BRACKET; judge: CONFIRM
- What changes: Landing 'Free for the first houses' line stops saying 'Built in San Francisco' and says 'Built for a small number of restaurants first'.
- Judge: Rechecked: main Landing.tsx:1655 still contains 'Built in S...' (San Francisco). The PR is one file and the body records a founder request. It is public copy, so check the wording against the latest marketing answer.

## [UI] UI wording, layout and motion polish — 15 PRs (#1346, #1322, #1134, #1157, #1159, #1345, #1443, #1425, #850, #1946, #1971, #1846…)
- Bucket: POSITIVE_NEXT_BRACKET; judge: CONFIRM
- What changes: /help says 'not known' instead of 'none waiting' when a read fails; settings, model-off and web forms speak in house words and the gateway's own sentence; long words break on house pages; the settings mount margin; toasts from stores reach the toaster; the shift edit sends what update takes; /reports keeps its cuttings in place when arranged below 996 px (part 1 of 3); scrolling under reduced motion; the staff nav trims; the map says it plainly; connections type floor; an 'unreachable' helper in plain words.
- Judge: #1946 is the base of #1950 to #1953. The note that #850 is 'behind #851 and #852' has the stack backwards: #851 and #852 sit in the reports group. Not rendered.

## [UI] fix/review-shared-batch-1, fix/review-vendors (Oct review-walk PRs) — 2 PRs (#565, #688)
- Bucket: POSITIVE_NEXT_BRACKET; judge: DOWNGRADE
- What changes: 565 is a batch of shared review fixes. 688 is the /vendors walk (ADR 0319), a 71-file change set across the vendor page and document intake.
- Judge: Memory lists #688 as the R7 /vendors walk 'OPEN (ADR 0319/O...)'. It carries walk rulings and is over the 30K gate wall, so as written it cannot pass the audit gate. It needs splitting before it can be merged. Check whether ADR 0319 is on main.

## [UI] Menu find and dishes/cocktails small fixes (r51-r56) — 6 PRs (#1720, #1722, #1564, #1788, #1779, #1809)
- Bucket: POSITIVE_NEXT_BRACKET; judge: CONFIRM
- What changes: Menu find box keeps its words in the address and the page holds the menu's place while it reads; an opened dish's sheet fits a phone, is scrolled into view and its price note is read with the box; a drink just added is not hidden by a search.
- Judge: These are small, but #1700 is the root of the large menu stack (DOWNGRADED). Main may already cover 'a drink just added is not hidden by a search' through #1804 or #1806; check.

## [UI] r58/r60/r61 design-wave: motion, shell, tokens, type floor (non-aesthetic) — 22 PRs (#1831, #1836, #1842, #1844, #1845, #1847, #1851, #1858, #1860, #1862, #1865, #1866…)
- Bucket: POSITIVE_NEXT_BRACKET; judge: DOWNGRADE
- What changes: Route changes develop, popovers grow from their trigger with an arrow, sliding scope pills, 11 px type floor on sheets/calendar/cellar, phone-safe svh heights, orders on a phone as a contained strip, cocktail form opens when no animation frame runs, theme question waits for a first task, staff home says when you are on, tour offer is one 44 px line, empty receipts use the house empty state, legacy branches deleted on four public pages (-1034 lines), vendor cards get a face and 12-week sparkline, sparklines draw on the house ease.
- Judge: #1844 is also listed in the NEEDS_FOUNDER redesign group, so it goes to the founder. #1821 and #1847 also form the cellar group; count them here once. These sit on the r58 roots (DOWNGRADED) and are design-critic output that needs the selector pass (memory). 'Non-aesthetic' is arguable for motion, popovers and sparklines.

## [UI] c3 design polish (r58-r74 dashboard/settings/counter/consent) — 13 PRs (#1850, #1859, #1879, #1883, #1884, #1890, #1896, #1900, #1902, #1903, #1892, #1887…)
- Bucket: POSITIVE_NEXT_BRACKET; judge: CONFIRM
- What changes: Dashboard KPI row becomes a swipe strip of tiles on a phone; text floors rise to 11px on the sales calendar, Reports, Connections and Settings; calendar gets a legend, 36 ms draw-in, readable empty squares on dark; Settings and Connections open one group at a time behind a rail and hold the 375px phone width; a quiet counter folds to dots and the full counter slides in over 220 ms; data terms open as a short question with full text one tap away.
- Judge: The consent change (data terms open as a short question, with the full text one tap away) touches how legal terms are shown. It needs a founder or legal look before merging, not only design review. These need the design-selector pass too.

## [UI] dashboard house-money train (root #1175) — 8 PRs (#1176, #1181, #1352, #1353, #1354, #1360, #1590, #1604)
- Bucket: POSITIVE_NEXT_BRACKET; judge: CONFIRM
- What changes: Dashboard says an uncosted order's spend in words not a dash or $, shows money in the house's currency, sums vendor spend in one currency and says why a figure is held back, tells a new house it has no goods yet or none counted, and counts verified scanned papers as spend.
- Judge: #1604 is a root of the COGS stack. Conflicts with the c3 KPI-strip PRs (#1850 and others) in KpiRow.tsx; sequence them.

## [UI] deliveries and cost re-check wording (root #890) — 9 PRs (#1344, #1388, #1406, #1409, #1490, #1516, #1529, #1560, #1569)
- Bucket: POSITIVE_NEXT_BRACKET; judge: DOWNGRADE
- What changes: Receipts delivery card says verifying settles the cost, says whether a rejected or closed delivery's stock went back and lets you retry, shows staff who settles instead of buttons the gateway refuses, says why a give-back was refused, notifies who can give stock back, and the cost re-check speaks the page's language and says what it posted.
- Judge: The root is #890, which sits in the NEEDS_FOUNDER cost-settlement group, so this stack inherits that dependency. All 9 conflict with main.

## [UI] inventory goods-in-own-unit and staff views — 24 PRs (#1221, #1233, #1356, #1412, #1493, #1745, #1767, #1775, #1780, #1784, #1743, #1754…)
- Bucket: POSITIVE_NEXT_BRACKET; judge: DOWNGRADE
- What changes: Inventory reads foods and supplies in their own units (kg, litres), names goods instead of bottles in a goods house, hides what the house paid from staff and blocks staff writes, sorts Used a day within each unit, wine columns only on wine rows, kitchen-good use reads all of it, and counts taken at the door tick the setup count step.
- Judge: 'Hides what the house paid from staff and blocks staff writes' is a permission change buried in a UI group. #1602 is about 98% on main and is likely landed, so it is a forget candidate. This group is too heterogeneous for one call.

## [UI] low-stock and below-par wording (roots #781, #929) — 10 PRs (#873, #894, #1000, #1005, #1017, #1072, #930, #1003, #1010, #1247)
- Bucket: POSITIVE_NEXT_BRACKET; judge: DOWNGRADE
- What changes: Every low-stock reader says 'below par' with one answer (list, /ask, cellar, dashboard); the stats and alert list read all rows past 1000; Running low says each good's own unit and 2.5 kg not 2500 g; bottles on hand adds only bottle-counted rows; ADR 0362 records OD-161.
- Judge: #1010 carries ADR 0362, which records OD-161, a decision record (checked: 0362 is absent on main). Memory says ADR numbers come from the guard after sweeping refs and worktrees, so 'the slot is free on main' does not prove 0362 is unclaimed. Whether OD-161 was decided by the founder needs confirming before the ADR lands.

## [UI] shell, onboarding, menu and admin small fixes — 10 PRs (#1491, #1627, #1316, #1475, #1387, #1832, #1321, #1320, #1711, #1598)
- Bucket: POSITIVE_NEXT_BRACKET; judge: CONFIRM
- What changes: Rooms rail opens Get started / Learn & Help and counts 'No team yet'; Add-location country list shows whole and country box finds any name; a house resumed at the menu step types lines in its own money; pairing re-check starts clean; admin desk follows the role in the current house; stock movement logs say their unit; Who is writing shows dates in the house's day; /dishes tells dish from drink like /menu.
- Judge: Small, independent and mostly clean.

## [UI] counter row fixes — 3 PRs (#1724, #1758, #1155)
- Bucket: POSITIVE_NEXT_BRACKET; judge: CONFIRM
- What changes: Counter door-count row says days only past two days and names no bottle; the Seal row says '12 bottles' never '12 bottle'.
- Judge: Low-risk copy fixes. (The date '12-12' in the evidence is a typo for 11-12.)

## [UI] menu read/plan/price/matcher stack (fix/menu-*, feat/menu-*, r55/r56 menu), 11-12..11-18 — 45 PRs (#1053, #1377, #1390, #1392, #1398, #1401, #1405, #1408, #1415, #1422, #1452, #1474…)
- Bucket: POSITIVE_NEXT_BRACKET; judge: DOWNGRADE
- What changes: /menu: a dish has one price; typed lines are read as prices with no 25-line cap; a price in another money is not treated as the house's; the plan says clearly when a line fits two goods, a removed good, or an unknown switch; staff leave the current menu alone; a discarded drink can come off sale; Turkish courses are dishes and a Dessert cocktails section is drinks; ı matches as i; upload box says .xls cannot be read; read box fits a photo; a line shows its price history in house day; new 'type a menu' and 'find a line' entries; first menu can become current.
- Judge: 45 PRs, a superseded base (#1418 is in DROP), and a live r113/r114 menu stack (KEEP) on the same files. Positive-next for the whole group cannot be supported. It needs a per-PR supersession pass against main before any are bracketed. 'Staff leave the current menu alone' is a permission change.

## [UI] money, currency and locale wording (mobile, notices, goals, grants, credit, spend pacing, orders totals) — 13 PRs (#1170, #1341, #1329, #1319, #1279, #1288, #1282, #1275, #1327, #1196, #1206, #1289…)
- Bucket: POSITIVE_NEXT_BRACKET; judge: CONFIRM
- What changes: Money prints in the house's own currency (lira sign, no bare dollars) on the phone, notices, goals, grant limits, credit letters, spend pacing and the order confirmation; orders totals are not summed across currencies; one table turns stored unit codes into words everywhere; the phone asks for its own week.
- Judge: Real value for non-USD houses. Summing order totals across currencies is a correctness bug, not wording.

## [UI] orders page copy and small UI (missing order 404, vendor removed note, 11px floor, phone snap strip, whole-book list) — 6 PRs (#1331, #1445, #1358, #1857, #1848, #671)
- Bucket: POSITIVE_NEXT_BRACKET; judge: CONFIRM
- What changes: A link to a missing order asks the gateway and says so, and every order route answers a missing order with one 404; an open order says its vendor was removed; order row text floor of 11px; the stage snap strip follows the phone grammar; the orders list shows every open order from the whole book (paged).
- Judge: #1848 is a base for #1856. #671 has no walk record, so it is weaker than the rest.

## [UI] in-house words and layout (vendor-intel pages, cellar keg, recommendations key, settings 375px, push switch, sign-in code link, grantee own limit) — 7 PRs (#1172, #1137, #1138, #1342, #825, #999, #583)
- Bucket: POSITIVE_NEXT_BRACKET; judge: DOWNGRADE
- What changes: Skipped vendor pages, keg stock rows and recommendations stop printing internal keys and say it in the house's words; Settings fits a 375px phone; push gets a real switch and quiet hours say what they hold; the sign-in code mail carries a link the daily lock cannot close; a grantee sees their own grant limit on Today.
- Judge: A sign-in code mail link that 'the daily lock cannot close' bypasses a lockout control. That is a security decision, so route it to the sec-* review, not a UI bracket.

## [UI] landing Start free snap card (r60-d) — 1 PRs (#1849)
- Bucket: POSITIVE_NEXT_BRACKET; judge: CONFIRM
- What changes: The phone landing shows one Start free at a time and the platform as a snap card.
- Judge: Public landing page, so it needs a look check.

## [UI] r61 type floor (11px) on dashboard/orders/team — 3 PRs (#1854, #1855, #1856)
- Bucket: POSITIVE_NEXT_BRACKET; judge: CONFIRM
- What changes: Small text on the KPI row, the order page frame and /team plus the house shell is raised to at least 11px, so tiny labels become readable.
- Judge: Trivial, but it rides behind the r60 bases.

## [UI] fix/r83-r84 unreachable-gateway words + dead wrapper (stack on r82 words helper #1946) — 4 PRs (#1950, #1951, #1952, #1953)
- Bucket: POSITIVE_NEXT_BRACKET; judge: CONFIRM
- What changes: When the gateway cannot be reached, orders, receiving, calendar, recommendations, locations, settings, team and providers say so in plain words instead of a raw error. #1953 deletes the dead CellarRegistersOnboarding wrapper, which changes no behaviour.
- Judge: Clean, low-risk wording.

## [UI] fix/r98 taste jump focus — 1 PRs (#1972)
- Bucket: POSITIVE_NEXT_BRACKET; judge: CONFIRM
- What changes: The 'How it tastes' jump link moves keyboard focus to the card heading, an accessibility improvement.
- Judge: Small accessibility fix.

## [UI] register / sign-in / auth fixes (one account step, one password box, no probing, lowercase emails, code mails the account address) — 15 PRs (#1313, #1314, #1315, #1124, #1106, #1107, #915, #916, #925, #950, #1148, #1249…)
- Bucket: POSITIVE_NEXT_BRACKET; judge: DOWNGRADE
- What changes: /register becomes one account step with a single password box and show toggle, Enter submits, and it names what is missing. The wordmark fits at 375px. The address is not probed while typing. The emailed sign-in code finds a held row and mails the account address. The reset request answers before any database round trip. A refresh or house switch no longer counts as a sign-in attempt. The session read says why it waits and no longer shows signed-out while busy.
- Judge: The change_kind is BEHAVIOUR, not UI. These affect account enumeration (probing), reset timing and attempt counting, all inside the sec-* scope. #950 depends on #931 (NEEDS_FOUNDER). Sequence after the sec-* ruling.

## [UI] reports page words, numbers and layout (opening three lines, tables say how many, small money two decimals, ledger says the year, swap sheet, cold-load outlines, windows say observed days, heat, role-in-flight) — 18 PRs (#1725, #1470, #1383, #1518, #1770, #1715, #1690, #1698, #1624, #1596, #1205, #1209…)
- Bucket: POSITIVE_NEXT_BRACKET; judge: CONFIRM
- What changes: /reports shows money in the house's number form with two decimals for small amounts, says 'last 365 days', says when tables stop short, keeps the opening to three lines on narrow windows and stops a swapped square lying over its neighbour. Cold-load outlines match the house sheet, role-in-flight draws as loading and not as a refusal, and 'Ruled off.' appears only after save. Cost of goods names what holds it back. Restock takes lead time from the vendor. A new good's demand reads from the day it was added. Till checks are read past 1,000 rows or refused.
- Judge: The live r113/r114 reports stack (heat, weekday, across) touches the same page. Sequence after that round. Reading till checks past 1,000 rows is a correctness fix.

## [UI] settings (Enter confirms pour, tax basis question, no source-file names) + vendors/onboarding tick — 7 PRs (#1399, #1481, #1135, #1741, #1629, #1798, #1740)
- Bucket: POSITIVE_NEXT_BRACKET; judge: CONFIRM
- What changes: In settings, Enter confirms the pour and a deep link waits for the page. The house is asked whether tax sits in its prices, and no page names a source file. A created vendor ticks the setup's vendor step, the goods step leaves cocktails out, a supplier that was added is not reported as 'not added', and a menu made current ticks the menu step.
- Judge: #1481's ADR (0359, #784) is not on main and is NEEDS_FOUNDER, so #1481 waits for #784. r114 #3121 also carries the tax basis on a sale's kept cost, so check for overlap.

## [UI] inventory/uncounted alert voice + low stock (OD-161) — 3 PRs (#813, #814, #842)
- Bucket: POSITIVE_NEXT_BRACKET; judge: DOWNGRADE
- What changes: A received wine not yet counted can run low and its alert says 'not counted yet'. Low stock reads the same way in the inbox, dashboard and /inventory.
- Judge: It is tied to OD-161, and ADR 0362 (in #1010) records that decision but is not on main. Confirm OD-161's status in OPEN-DECISIONS.md first. If it is still open, this goes to the founder.

## [BEHAVIOUR] feat/web-verify-email + fix/auth (session behaviour) — 4 PRs (#2513, #1092, #1782, #1766)
- Bucket: POSITIVE_NEXT_BRACKET; judge: DOWNGRADE
- What changes: Sign-in/auth behaviour fixes: verify-email routes depending on whether the account has a house (#2513), a busy gateway keeps the session and waits (#1092), a failed password reset caused by a connection drop is not a dead link (#1782), an invitation to a house you already belong to opens that house (#1766).
- Judge: These touch the same auth.controller, AuthContext and authStore files as the sec-* stack (#2975, #2976), which is waiting on the founder, and as the session, register and r58-d groups. Merging them now fixes the conflict order before the security decision is made. Sequence all auth work behind the sec-* ruling.

## [BEHAVIOUR] fix/* small bug fixes (money/currency, dashboard, vendors, documents, calendar) — 26 PRs (#1601, #1746, #1240, #1554, #1277, #1280, #1188, #1171, #1177, #1175, #722, #1235…)
- Bucket: POSITIVE_NEXT_BRACKET; judge: DOWNGRADE
- What changes: Many fixes with user-visible effect: cellar leaves/series/locks and approval-card money in the house's own currency; spend figures stop counting uncosted orders; advisers say they are off in house words; days-of-stock goals only behind the sales gate; vendor name added once per house; setup money step ticks; a house price's history can be read back; unread lines in a paper are said; documents gates stack on a phone; Ask panel keeps its request id on close (no second spend); a door receipt releases its reservation share; a cellar till name with a serve size joins its row; a credit claim keeps the door's reason; book turn settles on finish; admin desk readings land on their own.
- Judge: #692, #745 and #1797 are also listed in the CI tooling group (SAFE_NOOP); they are CI-only, so take them out of this group. #1235 and #698 are dev/test-only and belong in SAFE_NOOP. #1175 and #1280 are the roots of the dashboard-money and calendar stacks, so they land with those stacks. No PR has a re-check that its bug still reproduces on main.

## [BEHAVIOUR] fix/r113-*, fix/r114-mail-staff-guest-file, perf/r113-mail-people-once (current-round drafts with failing checks) — 6 PRs (#3036, #2995, #3052, #3016, #3095, #3018)
- Bucket: POSITIVE_NEXT_BRACKET; judge: DOWNGRADE
- What changes: A month can close while the house holds non-wine lots (new migration); drink photo paths of a foreign shape are no longer signed or removed; a par a person wrote is kept on update and carry; report working words no longer name raw field or response paths; staff cannot open a guest or team letter's file by id (privacy fix); the mail people list stops JIT-compiling (migration).
- Judge: None of these can go into a merge bracket until their checks pass. #3018 has failing migration-uniqueness, CodeQL and Security Scan checks, and #3095 (the staff-cannot-open-guest-file privacy fix) is the priority among them. These are fixer work for the live round, not a merge bracket.

## [BEHAVIOUR] Role, scope and tenancy gates (Oct review walk plus Nov 7 drafts) — 14 PRs (#564, #558, #550, #577, #561, #903, #1363, #901, #817, #582, #680, #796…)
- Bucket: POSITIVE_NEXT_BRACKET; judge: DOWNGRADE
- What changes: Who may do what gets stricter and safer: goal writes, order recurrence, schedule edits, POS hub writes, inventory removal and mapping need a manager; an order PATCH cannot approve; a failed role read means no role instead of a guess; integration grants stay in their own house; team reads fail closed and hide drafts; the phone feed shows no money to staff; vendor drafts withhold the price ceiling; MCP resources respect the tenant; notifications delete only one house's read rows and respect quiet hours. A staff member who used to do these things would now be refused.
- Judge: These are positive for security (tenant leaks, MCP scope, grants), so the tenancy fixes (#796, #817, #823, #824, #901) should go first. The role tightenings each change what staff can do. Map each one to a recorded ruling (ADR or review walk) before merging, because CLAUDE.md §0.1 treats any unrecorded permission choice as open. Two months stale.

## [BEHAVIOUR] Session, sign-in and registration drafts — 9 PRs (#902, #1136, #1242, #1210, #1248, #853, #897, #788, #1236)
- Bucket: POSITIVE_NEXT_BRACKET; judge: DOWNGRADE
- What changes: Sign-out actually ends the session; reading the session no longer counts as a sign-in attempt (stops spurious 429 and logout); the store follows the session; a new owner's setup never reloads; identity reads use the read budget; registration lowercases the email; invites keep their address; opening the first house is one transaction; the gateway lets browsers cache the CORS preflight answer for ten minutes.
- Judge: These conflict with the sec-* stack, which is waiting on the founder, on the same files. #788 is the parent of #1699 (welcome letter, NEEDS_FOUNDER). The registration-lowercase PR relates to #931's production data migration (NEEDS_FOUNDER). Sequence after the sec-* ruling.

## [BEHAVIOUR] Inventory, stock and low-stock behaviour — 9 PRs (#929, #1524, #1546, #1404, #781, #822, #833, #1169, #1673)
- Bucket: POSITIVE_NEXT_BRACKET; judge: CONFIRM
- What changes: Every good below its par (beer, spirit, food, not only wine) shows as low stock; an uncounted good is 'not counted', not out; a good with no cost still shows; no invented glass cost; inventory opens without waiting on its flag; the photo count reads the file it got; the POS review reads past 1000 rows; waiting invoices are counted instead of read.
- Judge: #929 has real value: it fixes low-stock for every non-wine good. Renumber its migration at merge, because a unique version does not guarantee order. #781 and #929 are roots of the low-stock wording stack and are tied to OD-161; check OD-161's status before merging.

## [BEHAVIOUR] Receiving, orders and door deliveries — 12 PRs (#1677, #1096, #1444, #787, #668, #666, #1283, #1273, #538, #1284, #672, #598)
- Bucket: POSITIVE_NEXT_BRACKET; judge: CONFIRM
- What changes: The door strip lists every open case count, not the last 500 events; unverified includes door deliveries; marking delivered books nothing for kept-by-measure goods; receipt verify counts once; paper owed on receipts; the receive price is kept as printed; a removed vendor takes no order; the vendor's open orders read whole; order approval and alert relays; order bodies and missing orders; blank follow-ups are not sent; orders fetch in pages.
- Judge: #538 is the parent ADR 0244 PR for #541/#542/#543, and ADR 0244 is not on main (that pair is NEEDS_FOUNDER). #538 is therefore not a plain fix; decide it with #541/#542. Memory notes #666 is the R3 price PR. Main has had heavy receipts work since (r111/r112), so expect rebase overlap.

## [BEHAVIOUR] fix/pos-* and logs POS pages — 3 PRs (#804, #798, #1278)
- Bucket: POSITIVE_NEXT_BRACKET; judge: CONFIRM
- What changes: POS lines with an unresolved mapping replay when the mapping is made; POS voids and refunds reach stock; the logs POS-check page pages on its own date.
- Judge: #804 is the root of the replay chain (#806 to #904 and the docs #834 to #841). #798 (voids reach stock) may overlap main's later void work (d75fce598 'a void gives back by its sale only'), so recheck it.

## [BEHAVIOUR] Menu photo, scan and wine studio drafts — 8 PRs (#773, #762, #778, #785, #811, #807, #1123, #803)
- Bucket: POSITIVE_NEXT_BRACKET; judge: DOWNGRADE
- What changes: A failed menu read leaves no orphan; menu photo bytes are read as sent and arrive readable; wine names fold the Turkish dotless i; the wine studio shows the library notice and writes promotions to real columns; house wine is the house's; wine ids are fetched in chunks.
- Judge: Main merged #2089 ('remove a failed read'), which may cover #773 (failed read leaves no orphan). Main's menu code has moved a lot (r105 to r114). The dotless-i work duplicates the wine fold group (#829 and onward).

## [BEHAVIOUR] Goals, insights and analytics reads — 5 PRs (#725, #730, #615, #619, #826)
- Bucket: POSITIVE_NEXT_BRACKET; judge: CONFIRM
- What changes: The insights route, MCP and export skip goals gated on sales; the insight feed gates goal pace; the owner's sales read net; stock-out counts open ml; recommendations fire on the house day. An owner would stop seeing goal-pace insights before the sales gate is met and would read net, not gross, sales.
- Judge: The stock-out PR (fix/stockout-counts-open-ml) is the base of #624, which carries ADR 0299. ADR 0299 is not on main, and neither is the stockout-counts-open-ml spec (both checked). The 'owner reads net, not gross' change is a metric-definition change and needs a recorded ruling.

## [BEHAVIOUR] r111/r112 gap fixes on already-live bases — 10 PRs (#2798, #2799, #2844, #2827, #2826, #2829, #2579, #2954, #2974, #2973)
- Bucket: POSITIVE_NEXT_BRACKET; judge: CONFIRM
- What changes: Mail replies leave from the mailbox the letter came in through with a switch in the composer, unproven grants never outrank the house sender; a drawer reached two ways draws both shares; a POS void nets on its own day; a failed time-zone read no longer says 'not set'; overtaken re-cost re-runs on newest revision; rounding bound of a priced share is stated; blur score reads sparse invoices; movers sheet notes credits in another currency.
- Judge: This is a good positive group: small follow-ups on bases that are already live. They need retargeting to main because their bases are closed. Choosing the mailbox a reply leaves from is a sender-identity change; run it through the gate.

## [BEHAVIOUR] g1/g2 till recipe mapping and taste — 7 PRs (#1909, #1914, #1932, #1918, #1919, #1921, #1910)
- Bucket: POSITIVE_NEXT_BRACKET; judge: DOWNGRADE
- What changes: A Toast order line that sells a drink recipe draws it; manager points a till button at a drink recipe and sees a check's mapping; unreachable gateway is said in words; a good's drawer says how it tastes and staff can describe it; exports carry kind, unit, vendor and sort the count sheet; boot frame matches the route and sign-in pages paint no sidebar.
- Judge: Checked: #1921's title says '(1/2 of #1919)', so it is a split of #1919, not a variant. Land one of them, never both. The taste-drawer PRs depend on the taste gateway now on main, so recheck them against it. #1910 sits on the r58 design wave (#1822).

## [BEHAVIOUR] Nov cost-of-goods / scanned-spend dashboard stack — 10 PRs (#1620, #1632, #1610, #1633, #1763, #1679, #1653, #1576, #1536, #1556)
- Bucket: POSITIVE_NEXT_BRACKET; judge: DOWNGRADE
- What changes: Dashboard 'Paid to vendors' tiles and month calendar count verified scanned papers as spend and say which papers are held back; reports figures follow the page's till window; each held-back good is named once; opening stock says what still waits for a stated cost; a sold-out good keeps its last cost; ice and plain water add nothing to a serve.
- Judge: #1653 is also listed in the perf SAFE_NOOP group. Counting scanned papers as spend changes what 'Paid to vendors' means. #1574 is a root here and also part of the NEEDS_FOUNDER cost-settlement group, so the stack inherits that founder dependency.

## [BEHAVIOUR] Nov inventory unit fixes — 5 PRs (#934, #1071, #1296, #1241, #1568)
- Bucket: POSITIVE_NEXT_BRACKET; judge: CONFIRM
- What changes: Each good keeps its own unit; page totals add weight to weight and volume to volume instead of mixing grams with millilitres; a carried good keeps the paper's size; Dashboard 'Lately' says 2 kg, not 2000 g; empty inventory page offers a way in for a kitchen.
- Judge: There is real value: mixing grams with millilitres is a correctness bug. Overlap with main's later unit work (5f6d2bece, d0cf8bf37) needs a per-PR diff.

## [BEHAVIOUR] calendar fixes (root #1280) — 7 PRs (#1281, #1285, #1323, #1324, #1325, #1446, #1448)
- Bucket: POSITIVE_NEXT_BRACKET; judge: CONFIRM
- What changes: Calendar counts the whole window, refuses entries it cannot draw, treats a running entry as in its window, reminds again when an entry moves, draws multi-day entries on each day, says an arrived order moved its entry, and makes a new entry all-day unless opened on an hour.
- Judge: Clean against main, so this is a good candidate. Renumber #1324's migration at merge.

## [BEHAVIOUR] cost readers and unknown-cost wording (root #945) — 10 PRs (#1007, #1011, #1147, #1163, #1178, #1182, #1174, #1357, #1378, #1190)
- Bucket: POSITIVE_NEXT_BRACKET; judge: CONFIRM
- What changes: An unknown or zero invoice cost shows as 'unknown' instead of $0 or free; inventory list, price locks and menu value read the agreed lot cost and count unpriced wines; legacy inventory pages, remove modal and batch-receive grid print money in the house's currency; cellar register rows say money in the house's currency; a lock's advice carries the figures its sentence states.
- Judge: There is real value: a $0 or free reading on an unknown cost misleads the owner. #1007 has partly landed. Re-measure read_error_baseline.json rather than merging it.

## [BEHAVIOUR] receipts door and delivery count stack (roots #1077, #1366, #1076, #1078) — 11 PRs (#1077, #1076, #1078, #1370, #1371, #1489, #1502, #1431, #1485, #1508, #1528)
- Bucket: POSITIVE_NEXT_BRACKET; judge: CONFIRM
- What changes: A Turkish e-invoice VKN with no country reads as Turkish; a document line can be paired to a good by hand; the paper shows what its reader said; the door asks bottles per case when the paper does not say, counts in words, a recount supersedes the first difference, a door count onto a verified delivery is costed or says who costs it, and a cost re-check returns what it posted.
- Judge: #1508 is 85% present on main and is a candidate to close after a diff.

## [BEHAVIOUR] goals, reports and insights wording — 7 PRs (#1586, #1628, #1705, #1326, #1456, #1118, #1688)
- Bucket: POSITIVE_NEXT_BRACKET; judge: CONFIRM
- What changes: A goal that cannot be read says why in the house's words and a failed read is refused, not summed to zero; staff get a goal's days left; a purchases goal reads in the house's money; Figures of record are held back for staff; the Reports sheet grid fits its width; insight cards name the item, never its id.
- Judge: Holding Figures of record back from staff is a permission change. Main already has 644abba97 ('staff get the withheld stubs back on goals, Figures of record'), which may contradict or supersede #1326 or #1456. Diff before merging.

## [BEHAVIOUR] sign-in and reset-link wording — 5 PRs (#1778, #1790, #1168, #952, #1104)
- Bucket: POSITIVE_NEXT_BRACKET; judge: CONFIRM
- What changes: A failed read of a reset link is a fault to retry, not an 'invalid link'; a failed password write is not a bad request; a sign-out is not counted as a sign-in attempt; invite doors use the shared sign-in lookup; a refused sign-up is said in words and the button holds through a 429.
- Judge: Goes in the same auth sequence, after the sec-* ruling (#2975 adds per-account backoff that interacts with the attempt counting).

## [BEHAVIOUR] lots, settlement and recipe pricing — 10 PRs (#1180, #1264, #1380, #920, #1112, #1578, #1537, #1164, #1231, #1938)
- Bucket: POSITIVE_NEXT_BRACKET; judge: DOWNGRADE
- What changes: Agreed prices book into lots at six places; a glass void and a delivery give stock back at their lot's cost; a dry-run job settles sales finalised before settlements existed; verified invoices say they settled already-sold bottles; a sold-out good is priced at what it last cost; a pasted size beats a count; a linked recipe line takes the shelf item's spelling; wine/spirit/beer/coffee/cocktail flavour words.
- Judge: A job that settles sales finalised before settlements existed rewrites historic cost on production, the same class as #893, which is NEEDS_FOUNDER. Main's d75fce598 ('a void gives back by its sale only; drop the ml-based return_glass_pour') may conflict with #1264's lot-cost void model. Verify before merging. This is ledger and ADR territory.

## [BEHAVIOUR] Sept-Oct non-draft stacks (approval price, claim memo, order letter edit) — 3 PRs (#543, #682, #687)
- Bucket: POSITIVE_NEXT_BRACKET; judge: DOWNGRADE
- What changes: Approvals read one price and the seal covers total, vendor and unit price; an open vendor claim can be settled against a credit memo, with a mark-as-memo route; owners and managers can edit, preview, publish, reset and restore versions of the order-request letter.
- Judge: These cannot be next. Their parents are #541/#542 (NEEDS_FOUNDER, ADR 0244 not on main) and #674 (moved to NEEDS_FOUNDER, ADR 0313 not on main). They inherit the founder dependency.

## [BEHAVIOUR] mail intake/reader/held-letter/reply/thread stack (fix/mail-*, 11-11..11-17) — 23 PRs (#1521, #1642, #1520, #1608, #1047, #1271, #1075, #1559, #1049, #1048, #1046, #1682…)
- Bucket: POSITIVE_NEXT_BRACKET; judge: CONFIRM
- What changes: Mail: every inbound door records a letter before anything else, so none is lost; the house sees an accurate intake count and a status that names the weakest mailbox; a held letter names its vendor and can be filed under a vendor from Who is writing (focus kept); a letter from any of a vendor's addresses counts as the vendor's; a reply finds its order and joins its thread; the house letter carries the reply address and a stored Message-ID; dates show their year and house time; a notice opens its letter; the vendor book empty state is explained; 'Mail' wording in leftovers.
- Judge: There is real value: 'every inbound door records a letter before anything else' prevents lost mail. HOLD status means the walkers already deferred it. Expect heavy overlap with r110 to r114 mail work, including the live r113/r114 mail stack (KEEP); sequence after that round.

## [BEHAVIOUR] receiving door counts (case needs its pack, no booking for volume-kept goods, late-count cost line) — 3 PRs (#1428, #1366, #1367)
- Bucket: POSITIVE_NEXT_BRACKET; judge: CONFIRM
- What changes: At the door a case count needs its pack size and counts are whole; the order's door books nothing into a good kept by measure; the door says what a late count did to its cost.
- Judge: Clean, small and of real value.

## [BEHAVIOUR] recipes, cost, dishes, documents, cocktails, inventory wording — 14 PRs (#1514, #1804, #1812, #1800, #1806, #1768, #1769, #2884, #2735, #1823, #1495, #1015…)
- Bucket: POSITIVE_NEXT_BRACKET; judge: CONFIRM
- What changes: A pasted recipe line written name first is read by its amount; a line sold by the dozen is read as twelve pieces and a unit can be corrected to dozen; a newly added dish shows even under a search; an open dish keeps typed text; cocktail refusals say their cause and the Section box offers sections in use; freight and fuel are shared by bottles; a mixed house's sentence sums only bottles and names kegs; cellar limits in plain words; nutrition card names saturates and shows the gateway's refusal; photo notes use house words and no page tells a house to set an API key.
- Judge: Sharing freight and fuel across bottles changes landed cost, which is ledger territory. Also, r114 #3125 is a freight-credit test in the live integ stack; check for overlap.

## [BEHAVIOUR] pos-hub mapping panel pour box and unresolved-line replay (code) — 8 PRs (#1391, #1306, #1349, #1350, #806, #840, #866, #904)
- Bucket: POSITIVE_NEXT_BRACKET; judge: CONFIRM
- What changes: The POS mapping panel gets a pour box that confirms the house pour and gives focus back; sale-size offers follow the good; a sale waiting on an unmapped item is replayed when the mapping is saved, a line that keeps failing goes to the back, and replay reaches Toast-door rows.
- Judge: Real value: unmapped sales are lost today. Land with #804 and the docs #834 to #841. #1349 and #1350 share numbers with the removed-vendor chain range; confirm the grouping.

## [BEHAVIOUR] receipts / receiving / door-count fixes (verify serialization, claim restated, new good from a paper line, door strip days/overdue, house currency, who settles) — 20 PRs (#820, #821, #1555, #1297, #1268, #1318, #1687, #1128, #1416, #1154, #1757, #1097…)
- Bucket: POSITIVE_NEXT_BRACKET; judge: CONFIRM
- What changes: Two verifications racing on one order write once, and a corrected verification restates its claim. A paper line the house does not carry becomes a new good with its own size. The door strip and uncounted strip say days and 'overdue'. Money prints in the invoice's, order's or house's currency. Only an owner or manager settles what a delivery cost. Staff are told who agrees and verifies. The model key is never printed to a house.
- Judge: #820 (the verify race) and #1130 (a model key is printed to a house, a secret exposure) should be pulled forward. Check whether #1130 is already fixed on main, because it is a live leak if not.

## [BEHAVIOUR] removed-vendor behaviour (standing orders pause, order not approved, order list says removed, /vendors remove control) — 5 PRs (#1337, #1338, #1339, #1348, #1351)
- Bucket: POSITIVE_NEXT_BRACKET; judge: CONFIRM
- What changes: Removing a vendor on /vendors pauses its standing orders and says so. A removed vendor's orders are not approved or auto-sent, and the order list shows 'vendor removed'.
- Judge: Real value: it stops auto-sending orders to removed vendors.

## [BEHAVIOUR] analytics money/currency + till working words — 7 PRs (#1204, #1208, #1328, #1369, #1447, #1455, #945)
- Bucket: POSITIVE_NEXT_BRACKET; judge: DOWNGRADE
- What changes: The till's and exports' working text stops naming fields, tables or null. The spend summary and insight feed read purchases in the house currency. Every good counts its own sales in menu engineering, analytics readers use the cost agreed at delivery, and staff are no longer sent the ledger and restock figures of record (a permission tightening).
- Judge: #1455 (staff stop seeing figures of record) may conflict with main's 644abba97 ('staff get the withheld stubs back on goals, Figures of record'), which already settled a staff-visibility rule. Diff first. #945 is the root of the cost-readers stack.

## [BEHAVIOUR] wine / Turkish dotless-i fold + wine studio + wine ids — 13 PRs (#829, #830, #831, #832, #869, #808, #810, #1149, #1189, #1637, #1661, #1202…)
- Bucket: POSITIVE_NEXT_BRACKET; judge: DOWNGRADE
- What changes: One shared letter fold treats Turkish dotless ı the same everywhere, so wine and vendor names match across spellings. Pre-fold vendor sightings are kept in the price ladder. Wine signatures are recomputed, merging not overwriting. A platform admin gets a refold review list. The Studio's Promote writes real columns and says the outcome. A wine read by id is read in the house's scope. A wine's price says whose money it is. An offer's amount never borrows a dollar sign. Cocktail search reads Turkish letters.
- Judge: #832 recomputes and merges stored wine signatures across the shared global library (memory: production has a global registry), so it is irreversible identity merging and should go to the founder like #893. 'A wine read by id is read in the house's scope' is a tenancy fix and should be pulled forward. Main has dotless-i tests (db6f2d2da), so part of this may have landed.

## [BEHAVIOUR] team page fixes (published weeks only, shift input checks, call-out/claim once, role and certificate, cover note names the person, read-failed) — 7 PRs (#818, #819, #1334, #1335, #1347, #1359, #1417)
- Bucket: POSITIVE_NEXT_BRACKET; judge: CONFIRM
- What changes: Staff see only published weeks, and managers see drafts marked as drafts. Shift, time-off and week inputs are checked before save. A call-out and an open-shift claim happen once. A staff claim has to match the shift's role and the person's certificate, and the cover note names the person. Failed file reads retry or are refused.
- Judge: Count #1347 here; the ghost row is dropped. A claim having to match the shift's role and certificate is a new rule; check that it maps to a recorded ruling.

## [BEHAVIOUR] e-Fatura tax rate + doc/web copy (ubl rate, refusal body sentence, no model key) — 2 PRs (#1507, #1343)
- Bucket: POSITIVE_NEXT_BRACKET; judge: CONFIRM
- What changes: An e-Fatura line keeps the KDV rate its file states (multi-rate invoices). A refusal's body says the same sentence as its message.
- Judge: Correct KDV is real value for Turkish houses. Check that the base still exists.

## [BEHAVIOUR] Performance with identical output (indexes, parallel reads, caches) — 7 PRs (#1606, #1650, #1651, #1678, #2132, #2136, #2915)
- Bucket: SAFE_NOOP_NEXT_BRACKET; judge: DOWNGRADE
- What changes: No screen changes in meaning: a house with nothing to say is not recomputed on each load; the report window and vendors reads use new house-first indexes; the shell counter and text meter read in parallel; the web client keeps its fresh window on the inventory drawer; the cellar titles count is cheaper.
- Judge: These are not no-ops for deployment. Index migrations on production tables need renumbering, and index builds can lock. Caching (#1606, #1678) can serve stale figures, which is a correctness risk in a money product. 'Identical output' was taken from titles; no before-and-after comparison was run.

## [NONE] dependabot/npm_and_yarn (patch/minor) — 2 PRs (#638, #2985)
- Bucket: SAFE_NOOP_NEXT_BRACKET; judge: CONFIRM
- What changes: eslint-plugin-prettier 5.5.4 to 5.5.7 and nodemailer 10.0.10 to 10.1.4, patch/minor with identical output. Nodemailer is the outbound mail library, so mail sending is nominally affected.
- Judge: #2985 is BEHIND, +74/-94 (lockfile). Treat nodemailer as runtime, not a no-op: the outbound mail send path needs a smoke test. Check 10.1.4 against advisories (CLAUDE.md §5b).

## [NONE] dependabot/pip (agent-orchestrator) — 9 PRs (#545, #551, #630, #631, #632, #635, #693, #694, #696)
- Bucket: SAFE_NOOP_NEXT_BRACKET; judge: DOWNGRADE
- What changes: Python dependency bumps for the agent orchestrator. Safe-looking: aiohttp 3.14.3 to .4, urllib3 2.1.0 to 2.8.0 (security), sentence-transformers 5.5 to 5.6. Risky majors: pandas 2 to 3, pillow 10 to 13, black 24 to 26 (reformat churn), orjson 3.9 to 3.12, respx. #635 (6.1.0) and #551 (5.6.0) conflict, so the same package has two PRs.
- Judge: 'SAFE_NOOP' does not hold for the group. pandas 3 and pillow 13 are breaking majors, and black 26 reformats files. Split the group: the urllib3 and aiohttp security patches go next, and the majors wait for a test run. #551 and #635 bump the same package, so close one of them. #2978 (sec deps) may also bump these pins; check for overlap.

## [NONE] chore/web dead-code and old docs (r51 drafts) — 4 PRs (#1201, #790, #1747, #774)
- Bucket: SAFE_NOOP_NEXT_BRACKET; judge: DOWNGRADE
- What changes: Deletes dead code with identical behaviour: five legacy report-grid components (-1802 lines), the unused edit-layout panel and widget selector, the dead invoice_ocr_service plus its test, and adds a guard against new callers of the dollar-only formatMoney.
- Judge: #790 and the #1747 to #1748 to #1749 stack delete the same legacy report grid. Choose one line and close the other, or they will conflict. #1201 is a guard, not dead code, and has 5 failing checks. Re-run a grep for importers on current main before merging any deletion.

## [NONE] mail perf and test-only (perf/mail-*, test/mail-letters-mutants) — 4 PRs (#1659, #1733, #1739, #1006)
- Bucket: SAFE_NOOP_NEXT_BRACKET; judge: CONFIRM
- What changes: No visible change: the waiting-vendors register and the sender routes read once instead of several times, and a mutation-hardened test for the thread-page SQL.
- Judge: Evidence comes from titles only.

## [NONE] menu perf (plan reads together, made-current not planned again) — 2 PRs (#1666, #1668)
- Bucket: SAFE_NOOP_NEXT_BRACKET; judge: CONFIRM
- What changes: No visible change: the menu plan reads what it needs in parallel, and a menu made current is not planned a second time.
- Judge: These sit inside the DOWNGRADED menu stack and cannot land before it.

## [NONE] perf: read-once / read-when-asked (onboarding, setup, auth, goals, mail, menu, wine library, cellar) — 12 PRs (#1660, #1702, #1713, #1718, #1731, #1719, #1803, #1810, #1703, #1712, #1572, #2902)
- Bucket: SAFE_NOOP_NEXT_BRACKET; judge: CONFIRM
- What changes: Fewer repeat server reads: the setup asks once and only for the person who runs it, the session value stays stable, goals are scored from the row already listed, mail sheets load when opened, the menu is not re-planned on tab return, the wine library reads four chunks at a time, and cellar frames use the settled 406px height. The screen output should be identical but faster.
- Judge: Changes to how the session value is memoised touch auth state. Treat that one as auth-sequence. The rest are fine.

## [DOCS_TEST_CI] dependabot/github_actions — 5 PRs (#552, #553, #554, #555, #556)
- Bucket: SAFE_NOOP_NEXT_BRACKET; judge: CONFIRM
- What changes: CI action version bumps only (github-script 7 to 9, setup-python 5 to 7, upload-artifact 4 to 7, codeql-action 3 to 4, checkout 4 to 7). No product behaviour changes. Main already uses checkout v7 in 39 workflow places and setup-python v6 in 8, so #555 now touches only the one leftover v4 line.
- Judge: No product effect. #2979 (sec-supply-chain-ci) pins Actions by SHA and overlaps these. Land #2979 first or drop these bumps, so they do not conflict in ci.yml. The 4 failing checks on #555 are still unread.

## [DOCS_TEST_CI] docs/ADR index rows and census (small docs fixes) — 13 PRs (#533, #539, #547, #648, #658, #663, #683, #686, #706, #754, #782, #786…)
- Bucket: SAFE_NOOP_NEXT_BRACKET; judge: CONFIRM
- What changes: Documentation only: decision-index (README) rows, ADR records, defect registers, audit reports, the generated ENDPOINTS.md, latency measurements, sw-walk notes. No product change. All conflict with a README that rebased many times, so each needs a re-cut.
- Judge: No product effect, but this is not mechanical. The defect registers and claims lines must be re-measured on current main (CLAUDE.md §5b) before landing, not merged as written. The regenerated ENDPOINTS.md is certainly stale and should be regenerated, not merged.

## [DOCS_TEST_CI] fix/ci tooling and audit gate — 4 PRs (#692, #745, #1797, #1785)
- Bucket: SAFE_NOOP_NEXT_BRACKET; judge: CONFIRM
- What changes: CI-only changes: audit gate streams its call so the correctness angle can finish, audit gate runs Sonnet only on ready PRs and skips docs-only, Playwright job pinned to ubuntu-24.04, deletion of dead letter-template builders (#1785, web chore). No product behaviour.
- Judge: No product effect, but #745 changes which PRs the audit gate audits, and that gate is ADR 0090 territory. If it skips docs-only PRs, docs carrying claims would go un-audited. Get a gate-owner ruling on it rather than treating it as a no-op. #1785 deletes letter-template builders; confirm they are not part of the ADR 0313 order-request path (#674, now NEEDS_FOUNDER).

## [DOCS_TEST_CI] test/r113-*, test/r114-*, fix/r114-nutrition-reach-flake (test-only drafts) — 7 PRs (#3035, #2997, #3000, #3065, #3130, #3129, #3126)
- Bucket: SAFE_NOOP_NEXT_BRACKET; judge: DOWNGRADE
- What changes: No product change. Adds tests: swap-row touch size and drawer layout shift in a browser, history usage SQL on a real database, a real waiter-sentence digest never reaches staff, reports trade e2e at 1440 and 375, two cost-restate pins (path independence and cycle unreachable), and a flake fix that lets the nutrition preview token reach the form before the save click.
- Judge: Confirmed: #3129's title says 'written first and failing'. Merging it alone turns main red, so it is not a no-op. #3129, #3130 and #3126 are r114 and belong with KEEP_IN_FLIGHT until their fixes land. Only #3035, #2997 and #3065 are clean, test-only candidates for next.

## [DOCS_TEST_CI] CI and dead-code cleanup (sec-supply-chain-ci, optional-inject guard, legacy report-grid stack part 2, dead ThemeToggle) — 4 PRs (#2979, #1683, #1748, #594)
- Bucket: SAFE_NOOP_NEXT_BRACKET; judge: CONFIRM
- What changes: No visible change. Pins GitHub Actions and sets least-privilege workflow permissions, non-root images, secret scanning. Adds a CI guard that fails an @Optional() constructor parameter with no DI token. Deletes ChartArrangementModal and DashboardGrid (unused). Deletes the unused ThemeToggle.tsx.
- Judge: #594 is confirmed (+5/-138, BEHIND, and memory records it CI-green on 10-08). #2979 is from the security audit and changes workflow permissions and container users, which can break deploy jobs. Its own body treats it as part of the sec-* set, so it should travel with that review rather than as a no-op. It also overlaps the dependabot actions bumps.

## [DOCS_TEST_CI] fix/html-to-text-redos-test-flake, fix/receiving-test-flake — 2 PRs (#629, #689)
- Bucket: SAFE_NOOP_NEXT_BRACKET; judge: CONFIRM
- What changes: Test-only flake fixes. Nothing changes for users.
- Judge: No product effect. Check whether main already fixed the same flake (as with #540) before merging.

## [DOCS_TEST_CI] perf/settled-cost-reads-only-its-rows and SQL proof test — 2 PRs (#1653, #846)
- Bucket: SAFE_NOOP_NEXT_BRACKET; judge: CONFIRM
- What changes: No visible change: settled-cost view reads only the rows asked about (same output, faster) and a SQL test pinning that a sale carries its cost.
- Judge: #1653 rewrites a cost view, which is a migration and not docs or test, so its change_kind is understated. Count #1653 here only.

## [DOCS_TEST_CI] perf / test / docs / CI with unchanged output — 11 PRs (#1827, #1764, #1290, #1742, #1750, #1664, #1676, #1656, #1484, #1709, #1710)
- Bucket: SAFE_NOOP_NEXT_BRACKET; judge: DOWNGRADE
- What changes: No screen or answer changes: CI caches Playwright Chromium; a test stops importing a page's export; a claims line reads the split boot load; letter sheets, menu camera, command page, drawer figures, receiving queue and a paper's reads load later or together; goal readings are not re-written within ten minutes; analytics view reads only one house's lots.
- Judge: #1676 narrows a tenant scope (a security-relevant behaviour change) and #1710 suppresses goal writes for 10 minutes (a data-freshness change). Neither is a no-op; move both to POSITIVE with a review. #1290 touches authStore and belongs in the auth sequence.

## [DOCS_TEST_CI] pos-hub replay: tests and decision/claims docs — 4 PRs (#834, #835, #836, #841)
- Bucket: SAFE_NOOP_NEXT_BRACKET; judge: DOWNGRADE
- What changes: No visible change: a spec pinning the POS-2 replay, and ADR/claims/tech-debt records for it. They only make sense with the replay code (previous group).
- Judge: A resolved-status claims line merged before its code fails CI (check_decision_claims.sh), so these are not safe on their own. Bind them to the replay group.

## [DOCS_TEST_CI] guards, claim re-pins, tests, env example, refactor — 5 PRs (#1807, #2504, #2700, #1638, #1244)
- Bucket: SAFE_NOOP_NEXT_BRACKET; judge: DOWNGRADE
- What changes: No visible change: lowers a read-error baseline, pins a first-frame hold test on reports Area/Line, re-pins an ADR-0229 claim, names the USDA key in .env.example, and moves session code out of the auth store.
- Judge: #1244 moves session code out of authStore, which is a refactor of auth state and not a no-op. It belongs in the auth sequence. #1807 must be re-measured, not merged.

## [DOCS_TEST_CI] test-only PRs — 3 PRs (#2079, #2715, #1721)
- Bucket: SAFE_NOOP_NEXT_BRACKET; judge: CONFIRM
- What changes: Adds tests only, with no change visible to users: mail every-conversation and gateway-contract tests, a cost line-kind re-post test, and an App client test.
- Judge: These need retargeting. Run each against main first, because a test written for an old base may fail on main.
