# 0407 — Only main deploys on Vercel; branches build no preview

- **Status:** Proposed
- **Date:** 2026-12-04
- **Decider:** Aldemir (founder). The founder authorized the merge train on 2026-12-03 and delegated its forks; this record is the session's call under that go, awaiting a founder lock.
- **Keywords:** vercel, preview, deploymentEnabled, ignoreCommand, rate limit, deploy cap, merge train
- **Links:** [[0219-a-merge-to-main-reaches-mudavym-com-and-we-can-prove-it-did]], [[0090-pr-audit-gate-autonomous-merge]]; merge-train plan D3 (`p4-scratch/sw-walk/merge-train/PLAN.md`, car 0); memory `vercel-deploy-rate-limit-2026-11-01`

## Context

Every push to any branch built a Vercel preview of the web app, because `apps/web/vercel.json` had no `ignoreCommand` (`scripts/check_web_deployed_sha.py:23` said so). Previews count against the same daily deployment cap as production. On 2026-11-01 the cap refused the production build of #721, so mudavym.com stayed on an old tip and `/l/day` returned 404 until Vercel built again the next day.

The merge train of 2026-12-04 lands about 1,500 kept round drafts in 6 batch PRs. Each batch branch would build previews on every push, and so would the round builders' branches. A refused production build mid-train would leave `main` and mudavym.com apart, and the train's deploy check (ADR 0219) would go red for a reason unrelated to the code.

The repo is connected to two Vercel projects. `apps/web/vercel.json` is the project that serves mudavym.com (`scripts/check_web_deployed_sha.py`). The repo-root `vercel.json` is the second project. It already skips commits that change no web path (`scripts/vercel_should_build.sh`), but it still builds a preview for any branch that touches `apps/web`, and every train batch does.

## Options considered

1. **`git.deploymentEnabled: {"**": false, "main": true}` in both `vercel.json` files, plus `ignoreCommand` in `apps/web/vercel.json`.** With `deploymentEnabled` false for a branch, Vercel creates no deployment at all. Its docs say a branch deploys if any matching rule is true, so `main` still deploys. The `ignoreCommand` is a second guard on the production project: `[ "$VERCEL_GIT_COMMIT_REF" != "main" ]` exits 0 (skip) on every ref except `main`. The root project keeps its existing `ignoreCommand` script, which always builds `main`. Chosen.
2. **`ignoreCommand` alone.** A skipped build still creates a canceled deployment. Vercel's docs do not say whether a canceled deployment counts toward the daily cap. Rejected because the cap is what this decision exists to protect.
3. **The Vercel dashboard setting "Ignored Build Step".** It would also cover old branches whose commits lack this change. But it is an account setting, outside the repo and outside review, and changing it is the founder's click. It stays optional and is not part of this record.
4. **Only `apps/web/vercel.json`, which is what the train plan named.** This leaves the root project building a preview for every train batch and every round branch that touches `apps/web`. Rejected: adding the same `git` key to the root file costs nothing, and `main` stays enabled in both projects.
5. **Do nothing.** About 6 batch PRs, each pushed more than once, plus the round builders' pushes, all in one day against a cap of about 100. The 2026-11-01 failure would repeat.

## Decision

Only `main` deploys. Both `vercel.json` files carry `git.deploymentEnabled: {"**": false, "main": true}`, and `apps/web/vercel.json` also carries `ignoreCommand: [ "$VERCEL_GIT_COMMIT_REF" != "main" ]`.

The deciding fact is that both settings are read from the commit being built. So the train's first commit turns previews off for every later train push, and production behaves as before: every push to `main` builds.

## Consequences

- No preview URLs for pull requests. The ADR 0090 gate and the merge-train walks already run on the local stack (`local-stack.sh`), not on Vercel previews, so no check loses its input.
- An old branch whose commits lack this change still builds a preview if anyone pushes to it. The round builders stay paused for the train (plan D7). The dashboard setting (option 3) is the only fix for old branches.
- Not confirmed in Vercel's docs: whether `"**"` matches branch names that contain a slash, such as `train/01-reports`. The first batch PR is the test. If its push creates a Vercel deployment, `"**"` did not match, and the `ignoreCommand` is what skipped it.
- Revisit if a preview becomes needed again, for example a design review on a phone. The signal is a founder request for a preview URL. Re-enable it per branch pattern, never with `"**": true`.

## Review trail

| Date | Reviewer | Outcome |
|---|---|---|
| 2026-12-04 | merge-train batch B1 builder (car 0) | Created |
