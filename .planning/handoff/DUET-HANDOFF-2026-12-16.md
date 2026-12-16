# Handoff to Duet, 2026-12-16

First version, written while round r115 was still running. The last section says
what to check before relying on it.

## Where things stand

- `main` is what runs in production. Vercel and Railway deploy on every push to it.
- About 1,000 pull requests are open, almost all drafts. Many have heads that are
  already in `main`. Check before using one:
  `git merge-base --is-ancestor <head> origin/main`.
- Nothing from round r115 is merged.

## Branches pushed from the founder's Mac

| Branches | What they are |
|---|---|
| `wip/mac-2026-12-16/*` (25) | 18 snapshots of uncommitted work, 6 local branches whose name GitHub already had, 1 loose commit |
| 112 others, original names | commits that had never been pushed; many are old or replaced by later work |

Cautions:

- None of the snapshots was built, tested or reviewed as a whole.
- `wip/mac-2026-12-16/dg-kpi` was stopped mid-merge and has conflict markers.
- `wip/mac-2026-12-16/main-checkout` sits on an old `main`. Take files from it; do not merge it.
- `public-pages`, `page-ports`, `page-finalization`, `page-actions` and
  `token-efficiency-ci` are September work, far behind `main`.

## Round r115

One pass over seven areas: reports, mail, onboarding, menu, invoices, drinks, inventory.
Its branches contain `r115`. To list its pull requests:

    gh pr list --state open --search "r115 in:title,body" --limit 200
    git branch -r | grep r115

The round was restarted once, and the restart planned some items again, so two pull
requests may cover the same thing. Compare before merging either.

## Not done

- No separate review pass over r115. Earlier rounds each had one, and it found real faults.
- Pull request 3103: its migration has not been run anywhere.
- Browser checks of the latest fixes, and the gzip check with curl.
- Follow-ups listed in pull request 2988.
- The nightly production check has not yet been seen running with its new gateway job.

## Setting up

- Copy `env.example` to `.env`. The real values are not in the repo; ask the founder.
- `CLAUDE.md` has the working rules, `.planning/decisions/README.md` the decisions,
  and `.planning/v3.0-TECH-DEBT.md` the known defects.
- Changes to the audit gate or `.github/workflows/` need the founder's own approval.

## Check before relying on this

Counts are from 2026-12-16 and move quickly. Run the commands above for current ones.
