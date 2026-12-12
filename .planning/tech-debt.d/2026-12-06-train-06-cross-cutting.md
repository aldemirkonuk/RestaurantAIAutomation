## The swallowed-read guard cannot see a `Promise.all` array destructure — OPEN — 2026-12-06

`scripts/check_read_errors_not_swallowed.py` matches only `const { … } = await`
(its `DESTRUCTURE` pattern). A read written as
`const [{ data: x }, { data: y, error: e }] = await Promise.all([...])` is not
scanned at all, so its dropped `error` is invisible, and a baselined read that
moves into that shape reads to the guard as fixed.

Found on merge-train batch B6 (`train/06-cross-cutting`): the batch moved
`document-intake.service.ts` editLine's status re-read into a `Promise.all` and
kept dropping its error; the guard reported the baseline row as fixed
(`baseline=1 actual=0`). B6 binds that read's error now. One more site in the
tree has the same shape on `main` 4042b8dcd and is still swallowed:
`apps/api-gateway/src/team/schedule.service.ts:122` (getWeek's `schedules`
read, `{ data: schedule }`), where a failed read answers the week with
`schedule: null` and no receipts, so `/team` prints no schedule status for a
week that may be published. Measured with a one-off scan of every array-destructured
`await Promise.all` in `apps/` and `packages/`: 2 sites, those two.

Fix: teach the guard the array shape (pair each `{ … }` element with its
`Promise.all` argument), bind `schedule.service.ts`'s error in the same change,
and add a self-test case for the shape.

**Severity:** medium (a guard that reads a hidden defect as a fixed one).

## editLine: a failed status re-read answers 500, and NOT_EDITABLE ignores the restore result — OPEN — 2026-12-06

`apps/api-gateway/src/procurement/documents/document-intake.service.ts:3406-3429`
(B6). When editLine's status re-read fails, the edit is taken back and the
caller gets an HTTP 500; the honest answer is 503 (try again, nothing changed)
or 409 (the document moved under you). On the `NOT_EDITABLE` path (`:3429`)
the restore's own result is not read, so a restore that failed still reads as
"nothing changed". Fix: map the failed re-read to 503, read the restore result
on both paths, and say a failed restore in the answer.

**Severity:** low (wrong status class; a silent failed restore is the real risk).

## GET procurement/conversations/history: staff read sent credit-claim letters outside ADR 0167 — OPEN — 2026-12-06

The Letters list (`GET procurement/conversations/history`,
`apps/api-gateway/src/procurement/procurement.controller.ts:1354`) has no role
gate, so staff can read sent credit-claim letters (240-char clipped bodies)
outside ADR 0167's ledger refusal for staff. This exposure predates B6. Fix:
gate the list to manager/owner as ADR 0167 does.

B6 also added a single-letter route, `GET procurement/conversations/history/:id`
(`getConversationLetter`), with no caller, no role gate and a 500 that
forwarded the raw database error. It was REMOVED before merge (coordinator
decision, 2026-12-06): a whole-letter read comes back only with the screen
that prints it, behind the same role gate.

**Severity:** medium (staff read money letters outside the ledger rule).

## OD-72 row still names sommelier_conversations' deleted browser consumer — OPEN — 2026-12-06

B6 deleted the last browser reader of `sommelier_conversations`
(`useSommelierQueries.ts`), but the register row
OD-72 (`.planning/decisions/OPEN-DECISIONS.md:159`) still counts it as a browser
consumer, which is why that table kept anon/authenticated DML. Fix: a
migration revoking `anon`/`authenticated` DML on `sommelier_conversations`
(with its own `DO $$` assertion, the OD-72/73 shape) and the row updated.

**Severity:** medium (a client grant with no client).

## Receipts credits queries refetch on every mount — OPEN — 2026-12-06

`apps/web/src/pages/receipts/next/useReceiptsNextData.ts:407` (and the other
credits reads) inherit `refetchOnMount: 'always'` from `apps/web/src/App.tsx`'s
QueryClient, so every visit re-reads credits it already holds. Fix: opt these
queries out (`refetchOnMount: true` with a `staleTime`), as other heavy
read-mostly lists do.

**Severity:** low (perf).

## Receipts: seal-before-sheet-loads race — OPEN — 2026-12-06

Still open after B6; see `2026-12-06-train-05-mail.md` ("sealing before the
first sheet has loaded jumps the page"). B6's e2e now seals only after the
first sheet has landed, which makes the test honest but leaves the product race.
Consider starting the sheet chunk's load when the receipts list mounts (or on
row hover), so the seal cannot outrun it.

**Severity:** low (layout shift on an early seal).

## /wines at 375 px: tab-row layout shift up to 0.10, intermittent — OPEN — 2026-12-06

Pre-existing, measured during the B6 gate: the register tab row
(`apps/web/src/pages/cellar/next/CellarNext.tsx:154`, `.cl-spine-nav`) is
hidden while auth/registers load and wraps differently once shown, scoring a
CLS of up to 0.10 at 375 px on some loads. Fix: reserve the row's height
(min-height for one wrapped row at 375) instead of `visibility: hidden` alone.

**Severity:** low (CLS at the "needs improvement" line).

## Post-deploy check owed: does Vercel pass the gateway's gzip through? — OPEN — 2026-12-06

B6 adds gzip in the gateway (`apps/api-gateway/src/common/compression.middleware.ts`).
Whether the Vercel rewrite in front of Railway forwards `Content-Encoding: gzip`
(and does not double-encode or strip it) is unverified. After deploy:
`curl -sI -H 'accept-encoding: gzip' https://mudavym.com/api/<a large JSON read>`
must show `content-encoding: gzip` and `vary: Accept-Encoding`, and the body
must gunzip to valid JSON.

**Severity:** low (a missed saving, or at worst a broken body; check once).

## Motion features failed: the page is drawn still, but later presence children are not — OPEN — 2026-12-06

`apps/web/src/lib/motionRecovery.tsx` (B6 gate fix) draws every `m` component
at its animation's end when the motion-features chunk cannot load (and was not
a stale chunk, or the one reload did not help). It does that through a root
`PresenceContext` with `initial: false`. A nested `AnimatePresence` provides
its own context to children it adds after its first render, so a dropdown
opened later in that degraded state (Sidebar, Header, SyncStatus,
RestaurantBranchSwitcher) still mounts at its `initial` (opacity 0). The
sign-in card and the shell itself are covered. Fix if it is ever seen: give
those four `AnimatePresence` blocks a still-aware `initial` or swap their `m`
for plain elements when still.

**Severity:** low (only after a non-stale features failure).

## Accepting a margin advice fails for a good with two master-wine rows — OPEN — 2026-12-06

Gate reviewer A, delta round. The list now folds a good's rollup rows
(`foldRollupByGood`, B6 gate fix), but the accept path in
`apps/api-gateway/src/pricing/margin-advice.service.ts` (~429-435) still reads
one good's rollup with `.maybeSingle()`. For a good with two master-wine rows
that read errors, and accept answers 500 "The recorded cost could not be read;
nothing was changed". It fails safe (nothing written) and was failing the same
way before B6. Fix: read that good's rows and fold them the same way.

**Severity:** low (a refused accept, never a wrong write).

## A folded cost is rounded to cents while the ledger keeps six places — OPEN — 2026-12-06

`foldRollupByGood` (`apps/api-gateway/src/inventory/fold-rollup.ts`) rounds a
folded weighted-average cost to 2 decimals; the six-places migrations store 6.
Only a multi-group good with a sub-cent cost differs. Margin advice now
inherits this through the B6 gate fix, as `/inventory` already did.

**Severity:** low.

## One reload flag serves both stale route chunks and the motion features — OPEN — 2026-12-06

Gate reviewers A and B, delta round. `reloadOnceForStaleChunk`
(`apps/web/src/lib/lazyWithRefresh.ts`) sets `chunk_reload` before reloading,
and only a successful lazy route load clears it. So (a) after a motion-triggered
reload, a later stale route chunk shows an error instead of reloading until a
route has loaded, and (b) if only the features chunk is missing after a deploy
and a route chunk loads in the moment before the reload commits, the flag can be
cleared and the next load reloads again. Also, a throwing `sessionStorage`
would make the recovery itself reject. Fix: give the features path its own flag,
cleared on a successful features load, and guard the storage calls.

**Severity:** low (needs a deploy where one specific chunk is missing).

## The gzip change has no decision record — OPEN — 2026-12-06

B6 (PR #2315, perf/p9-gateway-gzip, commit 8204a17db) adds `compressionMiddleware` to every gateway
answer. No ADR records why gzip lives in the gateway rather than at the edge,
or what it skips (events, ranges, small and non-text bodies). Record it with the
post-deploy check above.

**Severity:** low (a record, not a defect).

## The log scrub matches token prefixes case-sensitively — OPEN — 2026-12-07

Gate reviewer B, round 3 on PR #2987. `scrubUrl`
(`apps/api-gateway/src/common/error-tracking/sentry.service.ts:143`) finds
each `TOKEN_PATH_PREFIXES` entry with a case-sensitive `indexOf`, while
Express routes case-insensitively by default. A request to
`/api/v1/Calendar/Feed/<token>.ics` reaches the handler, and if it hits one of
the gzip middleware's rare warn paths (a second end, a failed send) the token
is logged unredacted. The same scrubber feeds Sentry, so this likely predates
B6; the web and Python scrubbers are meant to stay identical. Fix: match the
prefixes case-insensitively in all three runtimes, with a test per runtime.

**Severity:** low (the caller already holds the token; real clients send lowercase).

## Two web tests failed once on clock edges after B6 merged — OPEN — 2026-12-07

- `DocumentsReportsNext.test.tsx` "a filled timeline window whose oldest event
  is still today floors the routine count" failed on PR #2987's CI run
  47752225734 at about 30 s past New York midnight. It builds 100 events across
  the last 100 seconds with the real clock under the suite's pinned
  `America/New_York`, so near midnight only part of them count as "today"
  (it saw 32). Fix: fake the clock to mid-day in that test.
- `PlanPrep.test.tsx` "reads a plan kept under the old browser day once, and
  moves it to the house day" failed on main's CI run 47758049415 for merge
  b13c9091d (`expect(null).toContain('6')`) and passed on rerun. The merge's
  tree equals the PR head that passed, so it is a flake. The test fakes only
  `Date`, so the cause is not yet known; run it in a loop and around midnight
  to find it.

**Severity:** low (CI noise that has already cost a rerun on `main`).
