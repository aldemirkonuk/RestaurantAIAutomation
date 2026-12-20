#!/usr/bin/env python3
"""Generate the Python auto-send guard from its TypeScript source (ADR 0438).

Same arrangement, and the same reasons, as scripts/sync_commitment_patterns.py:
the two services ship as separate containers and cannot read one shared file.

    python3 scripts/sync_auto_send_guard.py            # write the Python module
    python3 scripts/sync_auto_send_guard.py --check    # exit 1 if it is stale
"""

import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TS_SOURCE = ROOT / "apps/api-gateway/src/common/orchestrator/auto-send-guard.ts"
PY_TARGET = ROOT / "services/agent-orchestrator/core/auto_send_guard.py"

HEADER = '''"""GENERATED FILE: DO NOT EDIT BY HAND.

Holds an AI-written vendor message for a manager when it reads like a promise to
buy or carries payment details (ADR 0438). It adds to core/commitment_patterns.py
and only ever turns "send itself" into "wait for approval".

Source:     apps/api-gateway/src/common/orchestrator/auto-send-guard.ts
Regenerate: python3 scripts/sync_auto_send_guard.py
"""

import re
import unicodedata
from typing import Dict, List

from core.commitment_patterns import contains_commitment_language

SOURCES: Dict[str, List[str]] = {
'''

FOOTER = '''}

# re.ASCII: "b", "d" and "w" classes mean the same here as in JavaScript.
_COMPILED = {rule: re.compile("|".join(p), re.ASCII) for rule, p in SOURCES.items()}

# Exactly the characters JavaScript counts as a space.
_SPACE = re.compile(
    "[\\\\s\\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000\\ufeff]+",
    re.ASCII,
)


def _has(rule: str, text: str) -> bool:
    return _COMPILED[rule].search(text) is not None


def plain(text: str) -> str:
    """The same words in one spelling, so a curly quote or an accent changes nothing."""
    text = text.replace("\\u2019", "'").replace("\\u201d", '"').replace("\\u0131", "i")
    text = unicodedata.normalize("NFKD", text.lower())
    text = re.sub("[\\u0300-\\u036f]", "", text).replace("\\u00df", "ss")
    return _SPACE.sub(" ", text).strip(" ")


def reads_like_a_promise(message: str) -> bool:
    """True when the message seems to order, accept or promise to pay."""
    text = plain(message)
    if _has("notAPromise", text):
        return False
    if _has("aboutThePast", text) and not _has("stillOwed", text):
        return False
    if _has("agreeing", text):
        return not _has("onlyAQuestion", text)
    return _has("amount", text) and not _has("asking", text)


def _is_card_number(digits: str) -> bool:
    """The check digit every payment card carries."""
    if digits[0] not in "3456":
        return False
    total = 0
    for i, char in enumerate(reversed(digits)):
        total += sum(divmod(int(char) * (1 + i % 2), 10))
    return total % 10 == 0


def has_payment_details(message: str) -> bool:
    """True when the message carries a card, a bank account, an ID number or a password."""
    text = plain(message)
    for match in _COMPILED["longNumber"].finditer(text):
        digits = re.sub("[ -]", "", match[2])
        start = match.start(2)
        # A card may be followed by its expiry date, so shorter readings count too.
        card = any(
            len(digits) >= n and _is_card_number(digits[:n])
            for n in (len(digits), 16, 15)
        )
        if card and not _has("productNumber", text[max(0, start - 30) : start]):
            return True
    if _has("iban", text) and _has("ibanBody", text) and not _has("parcel", text):
        return True
    return _has("paymentDetail", text)


def auto_send_holds(message: str) -> List[str]:
    """Why this message must wait for a manager. Empty when neither check objects."""
    holds = []
    if contains_commitment_language(message) or reads_like_a_promise(message):
        holds.append("commitment_language")
    if has_payment_details(message):
        holds.append("payment_details")
    return holds
'''


def render() -> str:
    source = TS_SOURCE.read_text(encoding="utf-8")
    table = re.search(
        r"AUTO_SEND_GUARD_SOURCES = \{\n(.*?)^\} as const;", source, re.DOTALL | re.M
    )
    if not table:
        raise SystemExit(f"Could not find AUTO_SEND_GUARD_SOURCES in {TS_SOURCE}.")
    body = re.sub(r"^\s*//.*$", "", table[1], flags=re.M)
    body = re.sub(r"^(\s*)(\w+):", r'\1"\2":', body, flags=re.M)
    body = re.sub(r",(\s*\])", r"\1", body).rstrip().rstrip(",")
    rules = json.loads("{" + body + "}")
    lines = []
    for rule, patterns in rules.items():
        for p in patterns:
            re.compile(p)
            if "(?<" in p or "(?P" in p:
                raise SystemExit(f"Not portable to JavaScript and Python: {p}")
        lines.append(f"    {json.dumps(rule)}: [\n")
        lines += [f"        {json.dumps(p)},\n" for p in patterns]
        lines.append("    ],\n")
    return HEADER + "".join(lines) + FOOTER


def main() -> int:
    expected = render()
    if "--check" in sys.argv:
        if not PY_TARGET.exists() or PY_TARGET.read_text(encoding="utf-8") != expected:
            print(
                f"{PY_TARGET.name} is stale. Run: python3 scripts/sync_auto_send_guard.py"
            )
            return 1
        print("Auto-send guard in sync.")
        return 0
    PY_TARGET.write_text(expected, encoding="utf-8")
    print(f"Wrote {PY_TARGET.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
