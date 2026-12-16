<!-- pr-audit-gate: pr=576 sha=b6eeebd4fdaa0e770b84123012ee70992a3ec6fd verdict=PASS -->
## pr-audit-gate: PR #576, verdict PASS

- **Head audited:** `b6eeebd4fdaa0e770b84123012ee70992a3ec6fd`, checked at the start and again before posting.
- **Base:** `main`. `origin/main` (b8192c2d5) is contained in the head, and the merge state is CLEAN.
- **Branch history:** the feature commit is fe712daa4, on c14aeca03. Main was then merged in three times; main is strict, and there was no rebase or force-push:
  - 19fa0e904 brought in #575.
  - 1a9e58d3f brought in #578 and #571.
  - b6eeebd4f brought in #567. Its DESIGN-FOUNDATION.md and sheet.css changes auto-merged in different hunks. The planner checked line by line that both sides' text survived, including `select.mdv-select` at sheet.css:722-757 and the §3 `roomForAct` paragraph.
- **CI (step 2):** all five of main's current required contexts are SUCCESS at this head:
  - CI Complete
  - Beverage identity key — SQL matches Python
  - Guest merge policy — zero false merges
  - Fresh database equals remote
  - Code queries only relations production has

  PR Audit Gate is also SUCCESS. Supabase Preview was skipped.
- **Gate-owned paths (step 4):** none. The planner ran main's `_owned_path` over all 33 files, and `scripts/` is untouched.
- **Roles (ADR 0090, 2026-09-17 amendment):**
  - `pr-merge-planner` (Opus): `PLAN: READY`.
  - `pr-merge-auditor` and `pr-merge-adversary` (Sonnet), run in parallel and independently: `APPROVE WITH NOTES` each.
  - The same planner, resumed for the final call: `VERDICT: HOLDS`.

### What was confirmed
- **No write without a click.** The only `setGroundChoice` caller is the /profile button's `onClick`. Mount and cached reads go only to `applyAccountGround`, which writes the device mirror and never the account. `onMutate` awaits `cancelQueries`, so a pending read cannot land stale. The guards at `groundChoice.ts:~401-408` cover an account switch mid-save.
- **Server scope.** `scopeOwnUserId` (`user-preferences.controller.ts:~28-50`) returns 403 for another user's id. The service deep-merges (`user-preferences.service.ts:89-100`), so `ground` cannot clobber guidance or other keys. That code is untouched.
- **Foreign `ground` values.** `isGroundChoice` gates `applyAccountGround`, and `readMirror` type-checks. A raw value reaches only `detail`, as a React text node.
- **ThemeMenu is fully removed.** Outside comments and tests, nothing renders or imports ThemeMenu, `.mdv-hdr__theme` or `.mdv-menu-note`. No `data-guidance` anchor targets a theme control, and no CLAIMS row names a deleted file.
- **Profile.** /profile has no legacy branch (`App.tsx:526`), `GroundChoiceSync` is mounted globally (`App.tsx:177`), and `useProfileNextData` no longer reads `useTheme`.
- **Header list.** The DESIGN-FOUNDATION header-control list matches what `HouseHeader.tsx:241-246` and `HouseShell.tsx:209-235` render.
- **Brackets.** All brackets (ADR 0169, profile.md, MOTIONS, the 12 page notes) are dated 2026-10-01 and attributed to the founder / DASH-W23. Old text is struck or kept, never deleted.

### Notes, none blocking (owed follow-ups)
1. **Failed save shows the button pressed.** After a failed save, Charcoal stays `aria-pressed` beside the "not saved" note. On failure `setGroundChoice` keeps `source`, and `groundIsKnown` reads only `source`. This matches ADR 0169 §A ("the chosen ground stays on screen") and the deleted ThemeMenu's behaviour. The failed-save test (ProfileNext.test.tsx, the 503 case) does not assert `aria-pressed`; add that.
2. **The ADR 0169 "Given up" sentence names the wrong mechanism.** It says only Tailwind `dark:` surfaces show a leftover `wineops-theme`. In fact `useStandaloneGround` reads `html.dark` for seals outside `.mudavym`. The exposure is close to what the sentence says, because `useStandaloneGround.ts:55-56` returns undefined inside `.mudavym` (AskPanel, every Sheet), and `/orders` has no legacy page (`App.tsx:377`). The founder already decided the fix ("Reset once, Mudavym only"), and it is built in #580 (`ThemeContext.tsx:31` `wineops-theme-v3`). #580's bracket on this paragraph should also correct the mechanism.
3. **Device mirror written before the account accepts (pre-existing, not in this diff).** The optimistic `setQueryData` in `onMutate` runs before the PATCH. `GroundChoiceSync` then calls `applyAccountGround` and writes the device mirror before the account accepts. A failed save can therefore pre-paint charcoal on the next load until the read corrects it. This contradicts the module's own comment. Two quick clicks can also resolve out of order. File as an OD with a re-checkable claim.
4. **Small doc items.** `inventory.md:82` still lists "theme menu", but as a dated 2026-09-04 history line. MOTIONS' "three right-hand controls" is loosely worded.
5. **ThemeToggle.tsx** is unused. A separate session owns removing it, after #576 and #580.

### Coordinator's runs on the merged tree (b6eeebd4f)
- web tsc 0
- full web vitest: 347 files, 4984 passed, 11 skipped
- claims 817/817
- On 1a9e58d3f (before #567 was merged in): eslint on the changed files exit 0, `vite build` OK
- Correctness reviewer: vitest on `pages/profile`, groundChoice, HouseShell and shellOverlays, 5 files, 176/176

### Limitations (not checked)
- No failing save was run live; the effects in note 3 are inferred from reading.
- /profile Charcoal was never pressed live, because that would save to the founder's account.
- No coverage or SARIF artifacts were fetched.
- This is a Claude Code session auditing from a shared repo, with no `pull_request_target`-style isolation. No gate-owned path changed.
