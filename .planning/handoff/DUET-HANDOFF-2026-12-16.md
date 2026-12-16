# Handoff to Duet, 2026-12-16

Replaces the earlier versions of this note. Counts are from 2026-12-16, 07:00Z.

## Where things stand

- `main` is what runs in production. Vercel and Railway deploy on every push to it.
- Live today: batch #3316 (56 pull requests), then batch #3319: #3311, #3317,
  #3279, a credit note fix and a test fix. The deploy check found the website and
  the gateway both on `b58b37784`.
- #3321 (take back an onboarding sheet) was merged at 15:04Z, after that. The pull
  requests it carries are still open: #3241, #3244, #3253, #3303, #3304, #3312,
  #3313 and #3314. Compare them with `main`, then close them.
- 984 pull requests are open, 899 of them drafts; 274 are based on `main`, the
  rest are stacked. About 726 of the older ones were not compared for duplicates.
- Round r115 is paused, not finished. No further round was started.

## Waiting, and in which order

None of these is live. CI runs only on pull requests based on `main`, so most
of the stacked ones have never had a CI run. Retarget and run CI first.

| Work | Order | What to know |
|---|---|---|
| Gmail push | #3242, #3248, #3250, #3254 | Review faults fixed and pushed. Never run against a live Gmail account. Give the migration a new number when merging |
| Serves from a pitcher | #3265, #3268, #3270, #3273, then #3218 with #3310, and #3239 | Faults fixed, tests pass locally. No browser check |
| Reports cards trading places | #3065, #3290, #3318 | #3318 fixes the size mismatch and an endless redraw. Not checked in a real browser. Its browser test is unfinished |
| Average-check goals | #3246, then #3280. #3256, then #3309 | Rounding fixed |
| Menu paste box | #3308 | Base `main` |
| Outlook mailbox decision | #3267 | Edits `decisions/README.md`, which the audit gate owns, so the founder must approve it |
| Fails the database parity check | #3177 | Not looked into further |

Overlap to expect: #3228 (on #3122) and `main` both make purchases by category
take a negative credit note off. `main` also covers a note where only the total is
negative. When the #3122 chain lands, keep `asCredited` from `main` and drop
`paperDirection`.

## Duplicates

Closed after comparing their diffs, branches kept: #3061, #3174, #3182, #3191,
#3196, #3199, #3201, #3202, #3203, #3204, #3214, #3215, #3216, #3219. Each has a
comment naming the pull request that covers it. #3106 is covered by #3015, live.

#1306 is replaced by #3317. #3156 sends a glass with no size, which the gateway
turns into 150 ml; compare it with #3317 before merging.

## Known faults left in live code

- A link between a till button and a good with no size still assumes 750 ml or
  150 ml in three places: the glass-pour SQL, the consumption log, and a glass link
  with no volume. Sizes the old panel invented and saved cannot be told from real ones.
- After a glass size is saved, the till panel says "Glass: size not set" until the
  waiting sales are processed. The size itself is saved.
- Purchases by category can count the deposit the wrong way on three rare credit
  note shapes: a lone minus on the subtotal or tax; a restocking fee stored as plus
  with no subtotal or tax; and no printed total, with the lines and the deposit
  stored with opposite signs. The grand total stays right only when the paper prints
  one. The code is `asCredited` in `purchases-by-category.ts`. It is not fixed.
- Setting a glass size through the sale-unit review API drops the button's drink
  link: `setSaleUnit` in `pos-mapping-review.service.ts` does not pass `cocktail_id`.
- Plan prep: if the list is opened before the house's time zone has loaded, a plan
  saved under the browser's day is shown but not moved to the house's day until the
  list is opened again. This is read from the code (`PlanPrep.tsx`), not reproduced.
- `/settings` (vendor terms table) and `/calendar` scroll sideways a little at 375 px.
- The dependency alerts on `main` have not been assessed. Start with the critical ones.

## Built but not connected. Fix before connecting

- `bills-export.ts` ignores a line's deposit kind, so a deposit can be filed as goods.
- `split_from_document_id`: whoever writes the route must check both papers are the same house's.
- `drinks_poured_vs_counted`: no CI job runs its SQL test in `supabase/tests`.

## Saved from the founder's Mac

| Branches | What they are |
|---|---|
| `wip/mac-2026-12-16b/*` (22) | r115 pieces stopped halfway, plus one safety copy of #3318 |
| `wip/mac-2026-12-16/*` (25) | older uncommitted work |
| 112 others, original names | commits that had never been pushed; many are old |

None was built, tested or reviewed as a whole. `wip/mac-2026-12-16/dg-kpi` has
conflict markers. `wip/mac-2026-12-16/main-checkout` sits on an old `main`: take
files from it, do not merge it.

## Never checked

- The migration in #3103 has not been run anywhere.
- Reports at 375 px, days of cover with a real number, a drink card with a till
  button, desktop notices with permission granted.
- gzip on the live site (the pages are served with br).
- Signed-in production pages. In the nightly check of 2026-12-16 the new gateway
  job passed and the page tests failed. The saved test account's sign-in was
  refused (401), so nothing behind the sign-in was checked: set `E2E_TEST_EMAIL`
  and `E2E_TEST_PASSWORD` again. Three public pages failed too. `/get-started` and
  `/onboarding` show the new design while `apps/web/e2e/nightly/manifest.json`
  (`public_pages`) says they have no switch, so that list looks out of date.
  `/register` shows the new design even with its switch forced off, which may be a
  real fault. Nobody has confirmed either.
- Follow-ups listed in #2988.

## Common failures

- "Code queries only schema that exists", with "file(s) appeared outside
  supabase/migrations": the branch lacks a line for its SQL test. 28 older pull
  requests based on `main` have this.
- `PlanPrep.test.tsx`, "reads a plan kept under the old browser day once", fails now
  and then and passes on a re-run. See Plan prep above.
- Two migrations with the same number: number them at merge, past everything on `main`.

## Setting up

- Copy `env.example` to `.env`. The real values are not in the repo; ask the founder.
- Work with stub logins for outside services until the founder supplies real ones.
  In your `.env`, clear the values of `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET` and
  `GMAIL_REFRESH_TOKEN`: `env.example` fills them with placeholder text, and the
  gateway would try Gmail with it. With them empty, the gateway's own mailbox
  never contacts Gmail, and a send is refused, not faked. Leave `GMAIL_USER` and
  `GMAIL_APP_PASSWORD` unset: with both, it really sends. A mailbox a house connects
  in the app has its own Google login, which these settings do not cover.
- Keep `TOAST_MOCK_MODE=true`.
- AI reading needs `ANTHROPIC_API_KEY` in the gateway (`env.example` does not list
  it), and `CLAUDE_API_KEY` and `GEMINI_API_KEY` in the agents. Without them, expect
  it to be unavailable.
- Do not change the logins set on Railway. The live services depend on them.
- `CLAUDE.md` has the working rules, `.planning/decisions/README.md` the decisions,
  `.planning/v3.0-TECH-DEBT.md` the known defects.
- Merging needs green CI and the audit in `.claude/skills/pr-audit-gate/`. Changes
  to that gate or to `.github/workflows/` need the founder's own approval.
