# 0440 — A letter is read, planned and written in that order, and each step is shown

- **Status:** Proposed
- **Date:** 2026-12-19
- **Decided by:** Aldemir asked for it 2026-12-19 ("And build it"). The word lists, rules and limits below are the session's, for him to correct.
- **Supersedes:** nothing. Adds to [[0438-a-promise-or-payment-details-wait-for-a-manager]]; loosens none of its holds.

## Context

One AI request read the vendor's email, chose a move and wrote the reply. It gave its reason after its choice, so the reason could be
made up afterwards. Nothing checked that what it "read" was in the email. The manager saw a letter and no explanation: the screen
also never showed why a draft was held, because it looked for a different shape than the one the gateway saves.

## Decision

**1. Reading uses a small fixed set of words.** The AI copies a phrase and picks two things from closed lists. Code does the rest.

| What people do with words | Our list | Who decides |
|---|---|---|
| The verb: what the phrase does | offers, asks, agrees, refuses, promises, changes, complains, informs | AI |
| The noun: what it is about | price, quantity, wine, stock, delivery, payment, paperwork, relationship | AI |
| Small words that soften | could, about, maybe, try to, a few, *belki*, *yaklaşık* … | code |
| Small words that set a condition | if, unless, minimum, as long as, *eğer*, *en az* … | code |
| "Not" inside a yes | not, never, can't, *değil* … | code |
| Time with no date | soon, shortly, asap, *yakında* … | code |

Small words are where people hide the meaning: "we can do 18" and "we could do around 18 if…" share every noun. Set phrases are
removed first, because "no problem" is a yes and "if you have any questions" is a goodbye. At most 6 phrases. Each must be found,
letter for letter, in the email; one that is not is thrown away and counted.

**2. Code makes the plan.** 17 rules are tried from the top, and the first that fits decides one of four moves: accept, counter,
clarify, escalate. The plan has fixed slots: one goal, one reason, up to 3 things to say, 3 things never to say, up to 2 things only
the manager can settle, up to 4 things that are not certain. Same reading and same facts, same plan, always.

**3. The letter follows the plan.** The AI reads, plans and writes in one request, in that order, with 5 worked examples. If its
move differs from the rules' move, the letter is written once more from the plan, and it waits for the manager either way.

**4. Facts are looked up by code, before the AI runs.** This house's own past prices for the wine, used only when there is no target
and only from 3 prices up. A shop price from the web is built but **off**; see below.

**5. The manager's words are understood too.** Short notes ("push back", "hold off", "firmer") have set meanings, in English and
Turkish. "Don't push back" is not "push back", and two opposite orders in one note make no guess. The house's way of writing is
learned from letters its people wrote or changed: greeting, sign-off, length, short forms, phrases they keep deleting. Nothing new is
stored. Drafts sent untouched do not count, or the AI would learn from itself.

**6. Everything is shown and kept.** The draft screen shows Understood, Plan, Not sure, Needs you, and how the manager's note was
read. The reading, facts, plan, rule name, model and instruction version go to `decision_log`, so a decision can be run again.

## What this does not promise

- **The plan repeats exactly; the AI's reading may not.** Temperature is now 0 (it was 0.4), which makes it steadier, not certain.
- **Our holds only grew.** New holds: the AI and the rules disagree; no reading was given; a price
  came and we have no target (the order table stores "not known" as 0, which used to read as a target of 0.00). With full autonomy on, a price is now agreed
  by itself only when both chose "accept".
- **The rules are my first guess**, and his corrections are the point.

## A fault found on the way, and fixed here

After each vendor email the order's `negotiated_price` is set to the price the vendor named, and the next letter read that same field
as *our* target. A vendor who said 21.50 twice looked "at target" the second time, and with full autonomy on that could agree the
price. Now, until a person approves the order, a price the vendor named counts only when it is lower than our own (`ourTarget`). The
column itself is unchanged, because other screens show it as the latest price. Found by running against a local database, not by tests.

## Web search: built, off

It uses Serper, which the owners' data terms already name, only for a house whose owner accepted those terms, and sends only the
wine's name. The terms say those searches check a menu's wines, not a vendor's price, so turning it on (`VENDOR_PRICE_WEB_SEARCH=on`
and a `SERPER_API_KEY` in the gateway) needs the founder's word on that sentence first. Shop prices are not trade prices: they are
shown to the manager and never choose the move. The fee, about $0.001 a search, is not counted in the spend record.

## Alternatives rejected

| Option | Why it lost |
|---|---|
| Let the AI say how sure the vendor is | It answers differently on different days; the word "could" does not. |
| Two requests every time, reading then writing | Doubles the cost and wait for the letters where both already agree. |
| Show the AI's free-form thoughts | Long, and it can describe reasons it did not use. Fixed slots can be checked. |
| Claude's own web search | A new company in the data terms, which every owner would have to accept again. |
| A new table for each manager's style | Sent letters already hold it, and can be deleted in one place. |

## Consequences

- One more place to keep up: new words go in the lists in `apps/api-gateway/src/common/orchestrator/letter-trail/`, and
  `TRAIL_VERSION` changes with them.
- Each request is longer (instructions and the reading), so each email costs somewhat more. Not measured yet.
- The style belongs to the house, not to one person. A draft has no single manager until someone opens it.

## Review trail

| Date | Reviewer | Outcome |
|---|---|---|
| 2026-12-19 | Session | Built. Rules, worked examples and the whole path tested with a stand-in AI. **Not yet run with the real AI**, so how well it picks phrases is not known. |
