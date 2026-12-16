# Handoff to Duet, 2026-12-16

Replaces the earlier versions of this note. It describes `main` at `cccaa847e`
(#3330); anything merged after that is not covered. The code behind the listed faults
was read again; the screens were not looked at again. `main` was moving while this was
written, so check the state of a pull request before acting on it.

## Where things stand

- `main` is what runs in production. Vercel and Railway deploy on every push to it.
- Merged on 2026-12-16, in this order: #3274 (the nightly gateway check), #3316 (56
  pull requests), #3319 (with #3311, #3317 and #3279), #3321, #3329, #3330. The chains
  the earlier versions of this note listed as waiting are in #3321 and #3329, except
  one commit of #3246 (see below).
- At 07:00Z, 984 pull requests were open, 899 of them drafts; 274 were based on
  `main`, the rest were stacked. CI runs only on pull requests based on `main`, so
  most of the stacked ones have never had a CI run. About 726 of the older ones were
  not compared for duplicates.
- Round r115 is paused, not finished. No further round was started.

## Left out on purpose, or missed

- Commit `dfa1b5a30`, the last one on #3246, is not in `main`. Without it, a line
  credited in full by a memo printed before tax can be refused over half a cent of
  rounding, and its cost is not worked out. Duet's #3332 carries it, but did not merge
  cleanly onto `cccaa847e`. If #3332 does not land, bring over this one commit, not the
  whole pull request: `main` already has the rest of #3246 under other commit ids.
- #2976 and #2979 touch files the audit gate owns, so they wait for the founder's word.
- `security.txt` was held out of #3330 on purpose. It is on the branch of #2953
  (closed), `fix/sec-web-headers-csp`. Its contact line is a placeholder, and merging it
  would publish that on the live site. Do not merge it until the founder names a
  monitored address.

## Overlap to expect

#3228 (on #3122) and `main` both make purchases by category take a negative credit
note off. `main` also covers a note where only the total is negative, so keep
`asCredited` from `main` and drop `paperDirection`. Duet's #3332 already does this.

## Duplicates

Closed after comparing their diffs, branches kept: #3061, #3174, #3182, #3191,
#3196, #3199, #3201, #3202, #3203, #3204, #3214, #3215, #3216, #3219. Each has a
comment naming the pull request that covers it. #3106 is covered by #3015, live.

#1306 is replaced by #3317. #3156 sends a glass with no size, which the gateway
turns into 150 ml; compare it with what #3317 changed before merging.

## Before rolling back

Do not put the gateway back to a version before #3330 on its own. Migration
`20291217100100` changed how password resets are stored, and the older gateway cannot
write them. It needs a migration first; the migration's own comment says which.

## Known faults left in live code

- A link between a till button and a good with no size still assumes 750 ml or
  150 ml in three places: the glass-pour SQL, the consumption log, and a glass link
  with no volume. Sizes the old panel invented and saved cannot be told from real ones.
- After a glass size is saved, the till panel says "Glass: size not set" until the
  waiting sales are processed. The size itself is saved.
- Purchases by category can misread three rare credit note shapes:
  - a lone minus on the subtotal, or on the tax when no subtotal is printed;
  - lines, deposit and restocking fee all stored as plus beside a minus total, with no
    subtotal or tax;
  - no printed total, with the lines and the deposit stored with opposite signs.

  In the first two the deposit goes the wrong way. When a total is printed the grand
  total stays right and the goods categories are out by twice the deposit. When none is
  printed (first shape only) the goods are right and the grand total is out by twice the
  deposit. In the third, nothing on the paper says which way is right, so the deposit
  and the grand total may be wrong. The code is `asCredited` in
  `purchases-by-category.ts`. It is not fixed.
- Plan prep: if the list is opened before the house's time zone has loaded, a plan
  saved under the browser's day is shown but not moved to the house's day until the
  list is opened again. Reproduced in a test with a late time zone. Nothing is lost:
  the old copy stays, and typing saves under the house's day. See `start()` in
  `PlanPrep.tsx`.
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

- These are live since #3329 and were tested only by automated tests. Gmail push for a
  house's mailbox has never run against a live Gmail account, and is off by default
  (`GMAIL_HOUSE_PUSH`). Selling several serves from a pitcher, reports cards trading
  places, and the reports money labels and axis ticks were never checked in a real
  browser. The browser test for the reports cards (#3318) is unfinished.
- #3330 is live. There is no record of anyone reviewing what its report-only page
  security rules report (`Content-Security-Policy-Report-Only` in `vercel.json`), or of
  anyone signing in and resetting a password in a browser since.
- The migration in #3103 has not been run anywhere.
- Reports at 375 px, days of cover with a real number, a drink card with a till
  button, desktop notices with permission granted.
- Signed-in production pages. The nightly check of 2026-12-16 ran at 13:04Z, against
  #3319's build (`b58b37784`); #3321, #3329 and #3330 came later. The new job that asks
  whether the gateway answers passed. The page tests failed, and the gateway contract
  tests could not run. The saved test account's sign-in was refused (401), so nothing
  behind the sign-in was checked: set `E2E_TEST_EMAIL` and `E2E_TEST_PASSWORD` again.
  Three public pages failed too. `/get-started` and `/onboarding` show the new design
  while `apps/web/e2e/nightly/manifest.json` (`public_pages`) says they have no switch,
  so that list looks out of date. `/register` shows the new design even with its switch
  forced off, which may be a real fault. Nobody has confirmed either.
- Follow-ups listed in `.planning/tech-debt.d/2026-12-06-train-06-cross-cutting.md`.

## Common failures

- "Code queries only schema that exists", with "file(s) appeared outside
  supabase/migrations": the branch lacks a line for its SQL test. At 07:00Z, 28
  older pull requests based on `main` had this.
- `PlanPrep.test.tsx`, "reads a plan kept under the old browser day once", fails now
  and then: on #3320, and on `main` after #3330, where it also stopped the deploy
  check. It clicks before the house's time zone has arrived, the Plan prep fault above.
  Until that is fixed, re-run the failed job.
- Two migrations with the same number: number them at merge, past everything on
  `main`.

## Setting up

- Copy `env.example` to `.env`. The real values are not in the repo; ask the founder.
- Use a local database. Never put the production `SUPABASE_SERVICE_ROLE_KEY` in a
  local `.env`: a local gateway starts its scheduled jobs by itself, and one of them
  looks every minute for letters waiting in the database and can send them from the
  houses' own mailboxes.
- Work with stub logins for outside services until the founder supplies real ones.
  In your `.env`, clear the values of `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET` and
  `GMAIL_REFRESH_TOKEN`: `env.example` fills them with placeholder text, and the
  gateway would try Gmail with it. With them empty, the gateway's own mailbox
  never contacts Gmail, and a send is refused, not faked. Leave `GMAIL_USER`,
  `GMAIL_APP_PASSWORD` and `GMAIL_PASSWORD` unset: with the first two the gateway really
  sends, and with the first and last the agents do. A mailbox a house connects
  in the app has its own Google login, which these settings do not cover.
- Keep `TOAST_MOCK_MODE=true`.
- AI reading needs `ANTHROPIC_API_KEY` in the gateway (`env.example` does not list
  it), and `CLAUDE_API_KEY` (or `ANTHROPIC_API_KEY`) and `GEMINI_API_KEY` in the
  agents, which ignore the `GOOGLE_API_KEY` line in `env.example`. Without them, expect
  it to be unavailable.
- Do not change the logins set on Railway. The live services depend on them.
- `CLAUDE.md` has the working rules, `.planning/decisions/README.md` the decisions,
  `.planning/v3.0-TECH-DEBT.md` the known defects.
- Merging needs green CI and the audit in `.claude/skills/pr-audit-gate/`. Changes
  to that gate or to `.github/workflows/` need the founder's own approval.
