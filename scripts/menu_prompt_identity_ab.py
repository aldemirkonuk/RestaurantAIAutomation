#!/usr/bin/env python3
"""
Re-measure the scan prompt's identity agreement after a prompt change
(r112 menu-r112-2; the 0.909 bar in scan-parser.service.ts and
.planning/07-reference/MENU_EXTRACTION_SCALE_PLAN.md "raw_text removed").

WHY
---
Every change to WINE_EXTRACTION_PROMPT changes what a billed read returns.
The raw_text removal was accepted because the new prompt agreed with the old
one (0.909) at least as well as the new prompt agreed with ITSELF on a rerun
(0.888). r110 menu-g1 (kind, section, dishes) and r111 menu-g3 (name_alt) both
changed the prompt after that measurement and neither was re-measured. This
script is the re-measure, so the number exists before the prompt is accepted.

METHOD (as the plan's, restated so it can be re-run)
----------------------------------------------------
Three runs per menu: A with the OLD prompt, B1 and B2 with the NEW prompt.
B1 vs B2 is the model disagreeing with itself; without it A vs B says nothing.
A line is keyed on what the menu prints, not how the model phrases it:
(producer, vintage, price), normalised. Keying on name gave ~0 agreement
between two runs of one prompt (the plan's warning), so name is not in it.
Only priced drink lines are keyed (a dish has no producer or vintage), and a
run that stopped at max_tokens is left out of the agreement (the service
splits such a menu; this script does not), and said. The exception is a menu
where the OLD prompt finished and a NEW-prompt run hit max_tokens: that is the
new prompt costing the reader a menu it could read, so the gate FAILS on it
rather than leaving the menu out (raw_text is what pushed Piccolo Sogno to the cap).

Agreement between two runs is the multiset Jaccard of their keys, pooled over
the menus both runs finished: sum(|X & Y|) / sum(|X | Y|). The plan does not
record how 0.909 was aggregated, so the GATE does not compare against 0.909
alone: it passes when cross-prompt agreement (mean of A-B1 and A-B2) is at
least the new prompt's self-agreement (B1-B2) minus NOISE_BAND, AND the new
prompt's own self-agreement is not under the recorded 0.888 minus NOISE_BAND
(otherwise a prompt that disagrees with itself passes by dragging the yardstick
down with it). Both numbers and the 0.909 bar are printed.

USE
---
  # 1. the two prompts, from two checkouts of apps/api-gateway
  scripts/menu_prompt_identity_ab.py dump --gateway <old-wt>/apps/api-gateway --out /tmp/ab/prompt-a.txt
  scripts/menu_prompt_identity_ab.py dump --gateway <new-wt>/apps/api-gateway --out /tmp/ab/prompt-b.txt
  # 2. the billed runs (needs ANTHROPIC_API_KEY; 3 calls per menu, claude-haiku-4-5, max_tokens 16000)
  scripts/menu_prompt_identity_ab.py run --prompt-a /tmp/ab/prompt-a.txt --prompt-b /tmp/ab/prompt-b.txt \\
      --out /tmp/ab/runs datasets/annotation_inbox/pdfs/Piccolo_Sogno_Wine_Menu.pdf ...
  # 3. the number and the gate (offline; exit 1 when the gate fails)
  scripts/menu_prompt_identity_ab.py score /tmp/ab/runs
"""
from __future__ import annotations

import argparse
import base64
import json
import os
import re
import subprocess
import sys
import urllib.request
from collections import Counter
from pathlib import Path

BAR = 0.909  # the raw_text A/B's cross-prompt agreement
SELF_BAR = 0.888  # the raw_text A/B's recorded self-agreement of the new prompt (B1 vs B2)
NOISE_BAND = 0.02  # cross may sit this far under self, and self this far under SELF_BAR, and still pass
MODEL = "claude-haiku-4-5"  # scan-parser.service.ts, the reader's model
MAX_TOKENS = 16000  # scan-parser.service.ts
RUNS = ("A", "B1", "B2")


def _norm(text: object) -> str:
    return re.sub(r"[^0-9a-z]+", " ", str(text or "").lower()).strip()


def _price(item: dict) -> float | None:
    for k in ("bottle_price", "by_glass_price"):
        v = item.get(k)
        if isinstance(v, (int, float)) and not isinstance(v, bool):
            return round(float(v), 2)
    return None


def keys_of(items: list[dict]) -> Counter:
    """The (producer, vintage, price) multiset of a run's priced drink lines."""
    out: Counter = Counter()
    for it in items:
        if not isinstance(it, dict) or it.get("kind") == "dish":
            continue
        price = _price(it)
        if price is None:
            continue
        out[(_norm(it.get("producer")), _norm(it.get("vintage")), price)] += 1
    return out


def agreement(pairs: list[tuple[Counter, Counter]]) -> float | None:
    inter = sum(sum((x & y).values()) for x, y in pairs)
    union = sum(sum((x | y).values()) for x, y in pairs)
    return None if union == 0 else inter / union


def parse_reply(text: str) -> list[dict]:
    """The reply's JSON array, fences and prose around it tolerated (as parseJsonResponse)."""
    t = re.sub(r"^```(?:json)?\s*|\s*```$", "", text.strip())
    try:
        v = json.loads(t)
    except json.JSONDecodeError:
        i, j = t.find("["), t.rfind("]")
        if i < 0 or j <= i:
            return []
        try:
            v = json.loads(t[i : j + 1])
        except json.JSONDecodeError:
            return []
    if isinstance(v, dict):
        v = v.get("wines") or v.get("items") or []
    return [x for x in v if isinstance(x, dict)] if isinstance(v, list) else []


def score(runs: dict[str, dict[str, dict]]) -> dict:
    """runs[menu][run] = {"items": [...], "stop_reason": str}. Pure, so it is tested offline."""
    finished = {
        m: {r: keys_of(v["items"]) for r, v in rs.items()}
        for m, rs in runs.items()
        if all(r in rs and rs[r].get("stop_reason") != "max_tokens" for r in RUNS)
    }
    left_out = sorted(set(runs) - set(finished))
    new_truncated = sorted(
        m for m, rs in runs.items()
        if "A" in rs and rs["A"].get("stop_reason") != "max_tokens"
        and any(r in rs and rs[r].get("stop_reason") == "max_tokens" for r in ("B1", "B2"))
    )
    pair = lambda a, b: agreement([(k[a], k[b]) for k in finished.values()])  # noqa: E731
    a_b1, a_b2, self_b = pair("A", "B1"), pair("A", "B2"), pair("B1", "B2")
    cross = None if a_b1 is None or a_b2 is None else (a_b1 + a_b2) / 2
    counts = {m: {r: sum(k[r].values()) for r in RUNS} for m, k in finished.items()}
    passed = (
        cross is not None and self_b is not None
        and cross >= self_b - NOISE_BAND
        and self_b >= SELF_BAR - NOISE_BAND
        and not new_truncated
    )
    return {
        "menus": sorted(finished),
        "left_out_truncated_or_missing": left_out,
        "new_prompt_truncated_where_old_finished": new_truncated,
        "A_B1": a_b1,
        "A_B2": a_b2,
        "cross": cross,
        "self_B1_B2": self_b,
        "bar": BAR,
        "self_bar": SELF_BAR,
        "noise_band": NOISE_BAND,
        "priced_drink_lines": counts,
        "gate": "PASS" if passed else "FAIL",
    }


def dump(gateway: Path, out: Path) -> None:
    js = "process.stdout.write(require('./src/menus/parsers/scan-parser.service').WINE_EXTRACTION_PROMPT)"
    text = subprocess.run(
        ["node", "-r", "ts-node/register/transpile-only", "-e", js],
        cwd=gateway, check=True, capture_output=True, text=True,
    ).stdout
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(text, encoding="utf-8")
    print(f"{out}: {len(text)} chars")


def call(prompt: str, pdf: Path, key: str) -> dict:
    body = {
        "model": MODEL,
        "max_tokens": MAX_TOKENS,
        "messages": [{"role": "user", "content": [
            {"type": "document", "source": {"type": "base64", "media_type": "application/pdf",
                                            "data": base64.b64encode(pdf.read_bytes()).decode()}},
            {"type": "text", "text": prompt},
        ]}],
    }
    req = urllib.request.Request(
        "https://api.anthropic.com/v1/messages", data=json.dumps(body).encode(),
        headers={"x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json"},
    )
    with urllib.request.urlopen(req, timeout=300) as r:
        payload = json.loads(r.read())
    text = "".join(b.get("text", "") for b in payload.get("content", []) if b.get("type") == "text")
    return {"items": parse_reply(text), "stop_reason": payload.get("stop_reason"),
            "usage": payload.get("usage"), "raw": text}


def run(prompt_a: Path, prompt_b: Path, pdfs: list[Path], out: Path) -> None:
    key = os.environ.get("ANTHROPIC_API_KEY")
    if not key:
        sys.exit("ANTHROPIC_API_KEY is not set: the runs are billed reads and were not made.")
    prompts = {"A": prompt_a.read_text(encoding="utf-8"), "B1": prompt_b.read_text(encoding="utf-8")}
    prompts["B2"] = prompts["B1"]
    out.mkdir(parents=True, exist_ok=True)
    for pdf in pdfs:
        for r in RUNS:
            dest = out / f"{pdf.stem}.{r}.json"
            if dest.exists():
                continue  # a rerun resumes; it never bills a finished call twice
            res = call(prompts[r], pdf, key)
            dest.write_text(json.dumps(res, ensure_ascii=False), encoding="utf-8")
            print(f"{pdf.stem} {r}: {len(res['items'])} lines, stop={res['stop_reason']}")


def load(out: Path) -> dict[str, dict[str, dict]]:
    runs: dict[str, dict[str, dict]] = {}
    for f in sorted(out.glob("*.json")):
        menu, r = f.stem.rsplit(".", 1)
        runs.setdefault(menu, {})[r] = json.loads(f.read_text(encoding="utf-8"))
    return runs


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = p.add_subparsers(dest="cmd", required=True)
    d = sub.add_parser("dump"); d.add_argument("--gateway", type=Path, required=True); d.add_argument("--out", type=Path, required=True)
    r = sub.add_parser("run"); r.add_argument("--prompt-a", type=Path, required=True); r.add_argument("--prompt-b", type=Path, required=True)
    r.add_argument("--out", type=Path, required=True); r.add_argument("pdfs", type=Path, nargs="+")
    s = sub.add_parser("score"); s.add_argument("out", type=Path)
    a = p.parse_args(argv)
    if a.cmd == "dump":
        dump(a.gateway, a.out)
    elif a.cmd == "run":
        run(a.prompt_a, a.prompt_b, a.pdfs, a.out)
    else:
        result = score(load(a.out))
        print(json.dumps(result, indent=2))
        return 0 if result["gate"] == "PASS" else 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
