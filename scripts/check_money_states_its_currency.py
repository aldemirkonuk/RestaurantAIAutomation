#!/usr/bin/env python3
"""A rendered money figure names the currency it is in, or says it has none.

WHY THIS GUARD EXISTS
---------------------
`restaurants.currency` said `USD` on all fourteen production houses — measured
2026-09-05, two of them in Türkiye and one in London — because the column
carried `DEFAULT 'USD'` and nothing ever asked (ADR 0117 Q25). The founder's
answer to Q30 was to clear every unattributable value to NULL, so **"currency not
recorded" is now a state the product will actually be in**, on houses that are
using it today.

Every screen that renders `$` or pins `currency: 'USD'` is a screen that will lie
about those houses. This guard counts them, holds the count in a baseline, and
fails when the count GOES UP. It is not a demand to fix them all in one pass —
the surface is large and most of these components have no house currency in
scope — it is a demand that the number only ever shrink.

WHY A BASELINE AND NOT A BAN
----------------------------
A ban would have to be turned off on day one, and a check that is off is
indistinguishable from a check that passes. The baseline is the honest shape used
by `check_read_errors_not_swallowed.py`: the debt is written down, per file, and
lowering a row is the only way to change it.

NEVER VACUOUS
-------------
If the scan matches NOTHING, that is a rotted pattern rather than a clean tree,
and this exits **2** — a guard that cannot check what it claims is a failure, not
a pass (ADR 0051, [[absence-reported-as-health]]).

USAGE
    python3 scripts/check_money_states_its_currency.py
    python3 scripts/check_money_states_its_currency.py --self-test
    python3 scripts/check_money_states_its_currency.py --write-baseline
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
BASELINE = REPO_ROOT / "scripts" / "money_currency_baseline.json"

ROOTS = ("apps/web/src", "apps/mobile/src", "apps/mobile/app")
SUFFIXES = (".ts", ".tsx")

# A currency pinned to a literal in a formatter, and a money string built from a
# bare dollar sign. Both assert a currency the house may not be in.
#
# Both are deliberately NARROW. An earlier draft also matched `>${` and
# `` `${ ``, which is every template literal in the repository: it reported 1,465
# "sites" across 381 files, most of them table cells and log lines. A guard whose
# number is mostly noise cannot be acted on, and a number nobody acts on is the
# same as no guard — so the patterns match only shapes that are money by
# construction.
PATTERNS = (
    # A currency pinned to a literal in a formatter.
    re.compile(r"""currency:\s*['"]USD['"]"""),
    # A dollar sign immediately in front of an interpolation: `$${total}`. In a
    # template literal that is a rendered money figure and nothing else.
    re.compile(r"""\$\$\{"""),
)

# Files that are ALLOWED to name a currency literal, with the reason. Each entry
# is a claim somebody has to be willing to write.
ALLOWLIST: dict[str, str] = {
    # A render test: the fixture STATES the distributor's own currency so the
    # panel can be asserted to print the stated one and never a default. The
    # literal is the test's premise, not a page's assumption (2026-09-05, p4bj).
    "apps/web/src/pages/connections/next/DistributorFeedPanel.test.tsx": "a fixture that states the vendor's own currency so the assertion can check the panel prints it",
    # The same shape one page over. `fmtMoney` stopped hardcoding `$` on
    # 2026-09-06 (founder's currency decision, rule 1), so the receipts fixture
    # has to STATE the document's currency for the money assertions to have a
    # premise at all. The sibling test in the same file uses a TRY document and
    # asserts the page prints `TRY` and NOT `$412.50` — which is the assertion
    # this literal exists to make possible (2026-09-06, p4bp).
    "apps/web/src/pages/receipts/next/ReceiptsNext.test.tsx": "a fixture that states the document's own currency so the assertion can check the page prints the stated one and never a default",
    # Same shape again: `fmtPrice`/`fmtEstimate` (promotions-format.ts) never
    # default a currency — a null one renders "currency not recorded"
    # (asserted directly by this file's own test), so every fixture LedgerLine/
    # WineWorth states the currency it is testing rather than letting one be
    # assumed (2026-09-18).
    "apps/web/src/pages/promotions/next/promotions-format.test.ts": "fixtures state each line's own currency (USD/EUR) so the null-currency and mismatched-currency assertions have a premise; the formatter itself takes currency from data, never a literal",
    "apps/web/src/pages/promotions/next/PromotionsNext.test.tsx": "same fixtures one layer up, for the page-level render assertions (the −4.6% figure, the code chip) that need a real currency to format against",
    # The table itself: naming USD is what it is for.
    "apps/web/src/lib/currency.ts": "the ISO 4217 table and the formatter that refuses to assume one",
    "apps/web/src/lib/countries.ts": "the one country table: `currency: 'USD'` there is Ecuador, El Salvador and the United States, which is the fact the table exists to hold",
    "apps/web/src/lib/currency.test.ts": "asserts the refusal, so it must name the literals",
    # Test-only (imported by LedgerCard/RollCall tests, never by the app): the
    # gateway's scorecard answer, whose claim money STATES the currency of the
    # claim's order. The views print what the answer states and a bare amount
    # when it states none (sc-format.ts `fmtMoney`) — ADR 0207, 2026-09-21.
    "apps/web/src/pages/providers/next/scorecard/scorecard-fixtures.ts": "a test fixture of the gateway's answer, whose money states its order's currency so the views can be asserted to print the stated one",
    # Test-only: the never-arrived refund box (ADR 0207 question 20) must print
    # the currency the ORDER states, and "currency not recorded" when it states
    # none; asserting both needs one stated currency literal. 2026-09-25.
    "apps/web/src/components/orders/__tests__/SealedRejectDie.test.tsx": "asserts the refund box prints the order's own stated currency, and 'currency not recorded' for a null one",
    # The public pages a stranger reads before they have a house (ADR 0320,
    # ADR 0344). No house currency exists there to use, and the founder's first
    # market is the US (founder answers 2026-10-08: US/SF and East Lansing), so
    # the your-numbers calculator asks the reader's hourly rate in dollars, and
    # the story's invoice, labelled invented, is in dollars. 2026-10-29.
    "apps/web/src/pages/landing/Landing.tsx": "the public landing's your-numbers calculator, read by a stranger with no house and so no house currency; the reader sets their own hourly rate, in dollars, for the US market",
    "apps/web/src/pages/landing/Landing.test.tsx": "asserts the dollar figure the calculator prints from the reader's own rate",
    "apps/web/src/pages/story/Story.test.tsx": "asserts the story's invented sample invoice ($32.40 held), which is in dollars by the page's own sample label",
    # The /reports and /receipts rebuild's tests (merge-train B1, 2026-12-04).
    # A cutting's view takes the house's money from its context
    # (`{ days, currency }`: the code useReportsNextData reads from the house,
    # or the unstated mark); these fixtures STATE that code so the money
    # assertions have a premise. The views never pin one. Test files only.
    "apps/web/src/pages/receipts/next/ReceiptsOlder.test.tsx": "a fixture document that states its own currency, as ReceiptsNext.test.tsx's does",
    # The receipts money cards' tests (merge-train B5, 2026-12-05). Each
    # literal is a field of a mocked gateway answer (coverage, price movers,
    # purchases by category, sealed changes, statement tie-out, the verified
    # CSV, the seal sheet's paper) that STATES its own currency, as the
    # gateway's answers do; the cards print the stated code. Test files only.
    "apps/web/src/pages/receipts/next/ReceiptsCoverage.test.tsx": "a mocked gateway answer that states its own currency, so the card can be asserted to print the stated code",
    "apps/web/src/pages/receipts/next/ReceiptsPriceMovers.test.tsx": "a mocked gateway answer that states its own currency, so the card can be asserted to print the stated code",
    "apps/web/src/pages/receipts/next/ReceiptsPurchasesByCategory.test.tsx": "a mocked gateway answer that states its own currency, so the card can be asserted to print the stated code",
    "apps/web/src/pages/receipts/next/ReceiptsSeal.test.tsx": "a mocked gateway answer that states its own currency, so the card can be asserted to print the stated code",
    "apps/web/src/pages/receipts/next/ReceiptsSealedChanges.sales.test.tsx": "a mocked gateway answer that states its own currency, so the card can be asserted to print the stated code",
    "apps/web/src/pages/receipts/next/ReceiptsSealedChanges.test.tsx": "a mocked gateway answer that states its own currency, so the card can be asserted to print the stated code",
    "apps/web/src/pages/receipts/next/ReceiptsStatementTieout.test.tsx": "a mocked gateway answer that states its own currency, so the card can be asserted to print the stated code",
    "apps/web/src/pages/receipts/next/ReceiptsVerifiedCsv.test.tsx": "a mocked gateway answer that states its own currency, so the card can be asserted to print the stated code",
    "apps/web/src/pages/reports/next/rp-compare-checks.test.tsx": "a view context that states the house's currency, so the cutting's money can be asserted to print the stated code",
    "apps/web/src/pages/reports/next/rp-compare.test.tsx": "a view context that states the house's currency, so the cutting's money can be asserted to print the stated code",
    "apps/web/src/pages/reports/next/rp-flat-zoom.test.tsx": "a view context that states the house's currency, so the cutting's money can be asserted to print the stated code",
    "apps/web/src/pages/reports/next/rp-goal-bullet.test.tsx": "a view context that states the house's currency, so the cutting's money can be asserted to print the stated code",
    "apps/web/src/pages/reports/next/rp-matrix.test.tsx": "a view context that states the house's currency, so the cutting's money can be asserted to print the stated code",
    "apps/web/src/pages/reports/next/rp-plot-keys.test.tsx": "a test-local axis formatter for a plot primitive that takes its format from the caller; plus a view context that states the house's currency",
    "apps/web/src/pages/reports/next/rp-plot.test.tsx": "a test-local axis formatter for a plot primitive that takes its format from the caller; plus a view context that states the house's currency",
    "apps/web/src/pages/reports/next/rp-rank-bars.test.tsx": "a view context that states the house's currency, so the cutting's money can be asserted to print the stated code",
    "apps/web/src/pages/reports/next/rp-room-pareto.test.tsx": "a view context that states the house's currency, so the cutting's money can be asserted to print the stated code",
    "apps/web/src/pages/reports/next/rp-stretch-plot.test.tsx": "a view context that states the house's currency, so the cutting's money can be asserted to print the stated code",
    "apps/web/src/pages/reports/next/rp-stretch.test.ts": "a view context that states the house's currency, so the cutting's money can be asserted to print the stated code",
    "apps/web/src/pages/reports/next/rp-table-bars.test.ts": "a view context that states the house's currency, so the cutting's money can be asserted to print the stated code",
    "apps/web/src/pages/reports/next/rp-table-sort-dom.test.tsx": "a view context that states the house's currency, so the cutting's money can be asserted to print the stated code",
    "apps/web/src/pages/reports/next/rp-tick-origin.test.tsx": "a test-local axis formatter for a plot primitive that takes its format from the caller",
    "apps/web/src/pages/reports/next/rp-till-withheld.test.tsx": "a view context that states the house's currency, so the cutting's money can be asserted to print the stated code",
    "apps/web/src/pages/reports/next/rp-unpriced-rows.test.ts": "a view context that states the house's currency, so the cutting's money can be asserted to print the stated code",
    "apps/web/src/pages/reports/next/rp-zoom.test.ts": "a view context that states the house's currency, so the cutting's money can be asserted to print the stated code",
    "apps/web/src/pages/reports/next/useReportsNextData.test.tsx": "the mocked /settings/currency answer: the house states its currency, so the hook's stated branch is exercised",
    # The inventory and invoices lanes' receipts tests (merge-train B4,
    # 2026-12-05). Each fixture is a paper, a coverage answer or a movers
    # answer that STATES the currency the gateway sends with it, so the money
    # assertions have a premise; the views print the stated code and never pin
    # one. Test files only, as B1's ReceiptsOlder.test.tsx.
    "apps/web/src/pages/receipts/next/ReceiptsCoverage.test.tsx": "the coverage answer states the house's currency, as the gateway sends it, so the card can be asserted to print the stated code",
    "apps/web/src/pages/receipts/next/ReceiptsPriceMovers.test.tsx": "the movers answer states each good's and each total's currency, as the gateway sends it, so the panel can be asserted to print the stated code and never add across codes",
    "apps/web/src/pages/receipts/next/ReceiptsPurchasesByCategory.test.tsx": "the purchases answer states the house's currency, so the card's figures can be asserted in the stated code",
    "apps/web/src/pages/receipts/next/ReceiptsSeal.test.tsx": "fixture documents that state their own currency, as ReceiptsNext.test.tsx's do",
    "apps/web/src/pages/receipts/next/ReceiptsSealedChanges.sales.test.tsx": "the sealed-changes answer states the paper's currency, so the changes can be asserted to print the stated code",
    "apps/web/src/pages/receipts/next/ReceiptsSealedChanges.test.tsx": "the sealed-changes answer states the paper's currency, so the changes can be asserted to print the stated code",
    "apps/web/src/pages/receipts/next/ReceiptsStatementTieout.test.tsx": "the statement and its papers state their own currency, as the gateway sends them, so the tie-out can be asserted to compare only within one stated code",
    "apps/web/src/pages/receipts/next/ReceiptsVerifiedCsv.test.tsx": "a fixture document that states its own currency, so the export can be asserted to carry the stated code",
    # The menu and drinks lanes' tests (merge-train B2, 2026-12-04). The drink
    # cards, the try-a-price line and the dish words take their money
    # formatter from the caller (`say` / `sayMoney`); these tests pass a
    # test-local one, or a house fixture that STATES its currency. Test files only.
    "apps/web/src/pages/__tests__/GetStarted.currency.test.tsx": "asserts the house is opened with the currency the person chose in the test (USD picked from the list), not a default",
    "apps/web/src/pages/cellar/next/recipe/DrinkCards.shares.test.tsx": "a test-local money formatter handed to cards that take their format from the caller",
    "apps/web/src/pages/cellar/next/recipe/DrinkCards.test.tsx": "a test-local money formatter handed to cards that take their format from the caller; plus a house fixture that states its currency",
    "apps/web/src/pages/cellar/next/recipe/TryPrice.test.tsx": "a test-local money formatter handed to tryPriceSaid, which takes its format from the caller",
    "apps/web/src/pages/cellar/next/recipe/dish-words.test.tsx": "a test-local money formatter handed to the dish words, which take their format from the caller",
    "apps/web/src/pages/cellar/next/recipe/recipeWords.test.ts": "a test-local money formatter handed to the recipe words, which take their format from the caller",
    # The symbol map is keyed BY currency and returns '' for an unknown one.
    "apps/web/src/components/documents/canonical-format.ts": "symbol lookup keyed by the document's own currency; unknown renders unsymboled",
    # Onboarding (merge-train B3, 2026-12-05). The house-contents proof test
    # gives the document ROW a stated currency (USD) and asserts the page never
    # prints it: the money is named only from the extracted currency. The
    # literal is the premise the assertion refutes. Test file only.
    "apps/web/src/pages/__tests__/HouseContents.proposal.test.tsx": "the document row states USD so the test can assert the page names the money only from the extracted currency, never from the row column",
}

TEST_HINTS = (".test.", ".spec.", "__tests__", "stories")


def scan() -> dict[str, int]:
    """Files with money that pins a currency, and how many sites each has."""
    found: dict[str, int] = {}
    for root in ROOTS:
        base = REPO_ROOT / root
        if not base.is_dir():
            continue
        for path in base.rglob("*"):
            if path.suffix not in SUFFIXES or not path.is_file():
                continue
            rel = str(path.relative_to(REPO_ROOT))
            if rel in ALLOWLIST:
                continue
            try:
                text = path.read_text(encoding="utf-8")
            except OSError:
                continue
            hits = sum(len(p.findall(text)) for p in PATTERNS)
            if hits:
                found[rel] = hits
    return found


def load_baseline() -> dict[str, int]:
    if not BASELINE.is_file():
        return {}
    return json.loads(BASELINE.read_text(encoding="utf-8"))["files"]


def self_test() -> int:
    failures: list[str] = []
    probes = (
        ("currency: 'USD'", 1),
        ('currency: "USD"', 1),
        ("`$${total.toFixed(2)}`", 1),
        ("return `$${n.toFixed(2)}`", 1),
        # NOT matched, on purpose: a plain interpolation is not money. Matching
        # it is what produced the 1,465-site number this guard was rewritten to
        # stop reporting.
        ("`<td>${row.name}</td>`", 0),
        ("currency: houseCurrency", 0),
        ("fmtMoney(n, currency)", 0),
        ("const cost = total * 2", 0),
    )
    for source, want in probes:
        got = sum(len(p.findall(source)) for p in PATTERNS)
        if (got > 0) != (want > 0):
            failures.append(f"{source!r}: matched {got}, wanted {'a hit' if want else 'none'}")
    if not (REPO_ROOT / "apps" / "web" / "src").is_dir():
        failures.append("apps/web/src is not there; this guard would scan nothing")
    if failures:
        print("SELF-TEST FAILED")
        for line in failures:
            print(f"  - {line}")
        return 1
    print(f"SELF-TEST PASSED ({len(probes)} probes, {len(PATTERNS)} patterns)")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--self-test", action="store_true")
    parser.add_argument(
        "--write-baseline",
        action="store_true",
        help="record today's debt. Only ever run this to LOWER a row.",
    )
    args = parser.parse_args()
    if args.self_test:
        return self_test()

    found = scan()
    if not found:
        print("== Money currency: the scan matched NOTHING.")
        print("   That is a rotted pattern, not a clean tree: this repository")
        print("   had 40+ sites when the guard was written. Exit 2 — a check")
        print("   that cannot check what it claims is a failure, not a pass.")
        return 2

    total = sum(found.values())
    app_files = {f: n for f, n in found.items()
                 if not any(h in f for h in TEST_HINTS)}
    if args.write_baseline:
        BASELINE.write_text(
            json.dumps({
                "_why": "Sites that render money with a pinned currency or a bare "
                        "dollar sign. ADR 0117 Q25/Q30. This number only ever goes "
                        "DOWN; raising a row is not an option, and a new file is a "
                        "new failure.",
                "_measured": "2026-09-05",
                "files": dict(sorted(found.items())),
            }, indent=2) + "\n",
            encoding="utf-8",
        )
        print(f"Baseline written: {len(found)} files, {total} sites.")
        return 0

    baseline = load_baseline()
    regressions: list[str] = []
    improvements: list[str] = []
    for path, count in sorted(found.items()):
        allowed = baseline.get(path)
        if allowed is None:
            regressions.append(f"{path}  NEW file with {count} site(s)")
        elif count > allowed:
            regressions.append(f"{path}  {allowed} -> {count}")
    for path, allowed in sorted(baseline.items()):
        now = found.get(path, 0)
        if now < allowed:
            improvements.append(f"{path}  {allowed} -> {now}")

    print(f"== Money currency: {len(found)} file(s), {total} site(s) that pin a "
          f"currency or print a bare dollar sign")
    print(f"   ({len(app_files)} of those files are product code, the rest tests "
          f"and fixtures)")
    print(f"   Baseline holds {len(baseline)} file(s), "
          f"{sum(baseline.values())} site(s).")
    print()
    if improvements:
        print("   FIXED since the baseline — lower these rows:")
        for line in improvements:
            print(f"     {line}")
        print()
    if regressions:
        print("FAIL -- money gained a pinned currency:")
        for line in regressions:
            print(f"     {line}")
        print()
        print("   A house whose currency is NULL renders these as dollars, and")
        print("   three production houses are not in dollars. Use the house's own")
        print("   currency and let it be null, or say 'currency not recorded'.")
        return 1
    print("PASS -- no new money asserts a currency nobody stated.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
