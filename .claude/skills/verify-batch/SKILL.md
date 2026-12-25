---
name: verify-batch
description: Decide whether a large batch of work may merge to main and deploy, without waiting for GitHub CI. Runs the mechanical checks locally, then independent reviewers who did not write the work. Use before merging any batch branch, or when asked to verify, approve or "check the work".
---

# verify-batch

Merging to `main` deploys to production. The founder chose (2026-12-25) to merge in
large batches on this verifier's word instead of waiting for GitHub CI. So this
is the last check before customers, and "I could not tell" means no.

## 1. Mechanical

```
python3 scripts/verify_batch.py --base origin/main
```

- Exit 0: continue. Exit 1: fix it. Exit 2: something could not run; make it run, or
  show the same check gives the same result on `origin/main` and say so in the report.
- A failure that is also on `origin/main` is not the batch's. Prove it by running that one check there.
- Work done in parallel lanes: `python3 scripts/lanes/check.py --lane <lane> --base <base> --head <branch>` for each.

## 2. Reviewers

One fresh agent per area, in parallel. Give each the diff and the goal, never the
author's reasoning. Each tries to break the work and cites a command it ran or `file:line`.

| Area | Must answer |
|---|---|
| Correctness | Does anything that worked stop working? Is a failed read shown as empty or zero? |
| Safety | Can one house see another's data? Can money, stock or an outside message move without a person confirming? |
| Pages | Look at the before and after screenshots. Is the main action obvious in three seconds? Was any fact or control lost, not just moved? |
| Tests | Was a test weakened, skipped or deleted to pass? Does each new test fail without its change? |
| Migrations | Is it safe on rows that exist now, and on the old code still running during deploy? |

## 3. Verdict

- **APPROVE**: mechanical exit 0 (or each exception proven), and every reviewer has no blocking finding.
- **REJECT**: anything else. Drop the failing piece from the batch and verify again; do not argue it through.

A verdict belongs to one commit. Any new commit needs a new run.

## 4. Merge

Only after APPROVE: one pull request for the whole batch, squash-merged with the
full verified commit sha passed as the expected head, so nothing newer slips in.
This is the founder's own route in ADR 0090: his word in chat, then a merge pinned
to the sha. His word covers the batch he was told about, not every later one.

Put the report in the pull request body: what passed, what could not run, what was left out.
Never post a `pr-audit-gate` PASS marker for this: that names a different audit.
If a hook or branch protection refuses the merge, stop and tell the founder; do not work around it.

## 5. After

Check that the production build of the merge commit succeeded and the live site answers.
If it did not, revert the merge first and investigate second.

## Never

- Change a limit, a test or a guard in the same batch it would otherwise fail.
- Report a page that could not be measured as passing.
