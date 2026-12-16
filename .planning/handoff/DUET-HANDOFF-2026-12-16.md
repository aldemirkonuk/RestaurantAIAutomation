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

## Update, 2026-12-16 04:50Z (round still running)

Weekly usage is at 91 %, so this section is written early. If nothing newer
follows it, the round stopped here. Nothing below is merged.

**Merge first: both faults are on `main` today**

- #3275: a credit note printed with a minus is added to spend in the CSV
  exports instead of taken off.
- `PosMappingPanel` invents 750 ml bottle and 150 ml pour sizes and saves them.
  Older fix: #1306, stranded on a closed base. A re-cut on `main` is being
  finished on `fix/pos-panel-states-no-size`.

**Do not merge until the named fix is in**

| PRs | Why | State at 04:50Z |
|---|---|---|
| #3241, #3244, #3253 | taking back a sheet removes nothing after about two minutes, and can delete a good a menu line uses | being fixed; #3303 and #3304 cover part |
| #3242, #3248, #3250, #3254 | Gmail push: a reconnected account, wrong "on" status, endless retries | #3242 and #3248 have fixes pushed; #3250 and #3254 not yet |
| #3265, #3268, #3270, #3273 | a re-sent check is re-stamped with today's serves while stock keeps the old draw | being fixed |
| #3256 | average-check goals are rounded to whole units | being fixed |
| #3218, #3239 | small wording and class faults | being fixed |
| #3280 | second half of #3246 | only after #3246, whose rounding fix is pushed |

**Merge only one of each:** #3245 over #3182. #3282 and #3283 replace #3174, but
check that #3196, #3215, #3216 and #3219 are carried. #3258 over #3191. These
pairs fix the same code in different ways: #3201/#3213, #3202/#3217,
#3203/#3221, #3199/#3209, #3204/#3229, #3208/#3214.

**CI:** it runs only on PRs whose base is `main`. At 04:15Z, 36 of 57 open r115
PRs had no CI result. Retarget and run CI before trusting a stacked PR.

**Review:** 42 r115 PRs had an adversarial review. PRs from #3276 up did not.

**Unfinished work with no PR**, saved under `wip/mac-2026-12-16/`: `menu-g5`
(guest menu tag), `dg-kpi` (drinks cards, has conflict markers) and
`onb-r115-tonight`. Do not take the one-line edit in `mail-fix-r115`.
