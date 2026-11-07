## The Mail tab on /communications is built narrow: six parts of the proposal are still owed — OPEN — 2026-11-07

Filed by `feat/comms-mail-tab` (proposal Phase C, L9 narrowed; founder /goal 2026-11-07), stacked on `feat/mail-people-and-threads-read` (`13be4283e`, the `/mail/*` reads).

**What is built.** A Mail and Letters tab strip on `/communications` (`apps/web/src/pages/communications/next/CommunicationsNext.tsx`), the tab is in the address (`?tab=mail`, `?with=`, `?thread=` open Mail, `?draft=` and `?reply=` still open on Letters). The Mail tab (`MailTab.tsx`) has a header sentence, a today line, the All and Waiting on you chips, one row per person with paging and no cap, a person's threads, a thread oldest to newest with 50 letters a page (`MailThread.tsx`), the drafted reply for owners and managers, and the intake sheet (`IntakeHealthSheet.tsx`). The conversation book's ledger left Letters for one line pointing to Mail. Proofs: `MailTab.test.tsx`, `mail-format.test.ts`, `CommunicationsNext.test.tsx` (describe "Mail and Letters"). Claims: `../decisions/claims.d/feat-comms-mail-tab.jsonl`.

**What is owed.**

1. **L6, the kinds.** Only vendor mail is stored (`storedKinds: ['vendor']`), so there are no Team, Guests or Strangers chips. One quiet line says so. Chips come when another kind is stored.
2. **Guessed placement.** No warning yet for a letter placed on a thread by a guess, and no act to move it to another thread.
3. **L2 and L3, Read again and held counts.** The sheet has no "Read again" act, and "Held at a door" prints an em dash with "not recorded yet" (`heldAtDoor` is null from the gateway). Only the house mailbox keeps a record of its reads, so every other door says "cannot tell" until a durable intake cursor exists.
4. **L10, entry points.** No notice, TwinSheet or command-palette entry opens a person or a thread yet. Today only the tab and a pasted `?with=` or `?thread=` link do.
5. **L11, dead hooks.** The hooks the old book used (`useConversationQueries.ts`, `useDraftEmailQueries.ts`) were left as they were; that lane is not this one. The page still reads the history for its two 30-day figures and for the held and refused reasons (next entry).
6. **Mounting under ADR 0357's Inbox tab.** ADR 0357 is not on this base. When it lands, the Mail tab moves under its Inbox tab rather than sitting beside Letters.

**Calls made, each the session's call under the 2026-11-07 /goal:**
- The page opens on Letters. Mail opens on a click or on `?tab=mail`, `?with=` or `?thread=`; `?tab=letters` wins over the other two.
- Switching tabs pushes history. Opening a person or thread replaces the address, as an opened draft does (COMMS-W35).
- The Waiting on you chip is local state, not the address.
- The 30-day glance strip, the failure banner and the Waiting section show on Letters only.
- Step 1 of the tour now points at the tab strip.
- The banner's name for the history read is now "the letter counts".
- The drafted reply opens over Mail where the page already mounts it, and `?thread=` stays in the address.
- The queued pull-back (COMMS-W23) moved into the thread view.
- Mudavym's mailbox and the house's Mudavym address are one door row, because a stored row cannot tell them apart.
- "Switched off" is a door state of its own, shown in the warn colour.
- APPROVED keeps "Approved · not sent".
- A person's threads page too ("Show older threads").
- The ledger row's settle motion (`cm-row-settle`) is retired (`MOTIONS.md`).
- `COMMS-2026-10-01-W36-TITLE-AND-BOOK-HEADING` now checks the title ink only, because the book heading left with the book.

**What closes it.** Each item above, as its own slice. Strike this entry when the last one lands.

## A Mail thread says why a letter was held or refused only while the book holds it — OPEN — 2026-11-07

Filed with the entry above.

**What is true.** `GET /mail/thread` returns `MailMessage` without `relayRefusalReason` and without `constraintFlags` (`apps/api-gateway/src/conversations/mail.types.ts`). ADR 0099 says the manager sees the gateway's refusal sentence on a refused draft, and COMMS-W22 says a held draft says why it was held, in words. Both used to show on the book's ledger row. The page now hands the thread what the book already read, keyed by the same `procurement_conversations` id (`bookFacts`, `MailThread.tsx`). A letter outside the book's window says "the reason could not be read with this thread". It never says no reason exists.

**What closes it.** The gateway adds both fields to `MailMessage`, and the thread reads them directly instead of from `bookFacts`.

## The mail read lane fails the read-columns guard: 3 unreadable reads over a ceiling of 2 — OPEN — 2026-11-07

Filed by `feat/comms-mail-tab`, found running `scripts/check_decision_claims.sh` on its base.

**What is true.** On `feat/mail-people-and-threads-read` at `13be4283e`, `python3 scripts/check_read_columns_exist.py` fails with "3 reads name columns this guard cannot resolve statically, over the ceiling of 2". As a result, claims ADR-0074 and ADR-0098 regress. The same script passes on `origin/main` (checked 2026-11-07 against a `git archive` of each tree). The new read is `mail.service.ts`'s `scoped(columns)`, which passes the column list as a parameter. This web lane changes no gateway file, so it inherits the failure; it does not cause it.

**What closes it.** The base lane makes its column lists literal, or raises the ceiling deliberately and says why.
