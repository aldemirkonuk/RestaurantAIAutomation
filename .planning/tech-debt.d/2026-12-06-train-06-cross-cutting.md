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
