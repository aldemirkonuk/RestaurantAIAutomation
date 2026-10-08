"""The results page's value ledger must say what VALUE-PROGRAM.md says.

`results/value/ledger.v1.json` is a hand summary of the judged record, one row
per hypothesis. A summary rots unless something re-reads it (CLAUDE.md §5b), so
each row cites the VALUE-PROGRAM.md line it summarises, and this test checks
that the line still names the row and still carries its outcome.
"""
import json
import re
from collections import Counter
from pathlib import Path

LAB = Path(__file__).resolve().parents[1]
LEDGER = LAB / "results" / "value" / "ledger.v1.json"
STATUSES = {"gate", "parked", "killed", "dropped"}


def _load(ledger: Path = LEDGER, root: Path = LAB) -> tuple[dict, dict[str, list[str]]]:
    doc = json.loads(ledger.read_text(encoding="utf-8"))
    files = {}
    for r in doc["rows"]:
        path = r["cite"].rsplit(":", 1)[0]
        if path not in files:
            files[path] = (root / path).read_text(encoding="utf-8").split("\n")
    return doc, files


def _section(lines: list[str], start: str, end: str) -> range:
    a = next(i for i, l in enumerate(lines) if l.startswith(start))
    b = next(i for i, l in enumerate(lines) if i > a and l.startswith(end))
    return range(a + 1, b + 1)  # 1-based line numbers inside the section


def problems(ledger: Path = LEDGER, root: Path = LAB) -> list[str]:
    doc, files = _load(ledger, root)
    out = []
    if doc.get("origin") != "derived":
        out.append("ledger origin must be 'derived': it summarises a judged record")
    ids = Counter(r["id"] for r in doc["rows"])
    out += [f"{i}: id appears {n} times" for i, n in ids.items() if n > 1]
    if doc.get("tier1") != 0:
        out.append("tier1 must be 0: no status here is decision-bearing")
    for r in doc["rows"]:
        rid, st = r["id"], r["status"]
        if st not in STATUSES:
            out.append(f"{rid}: unknown status {st!r}")
            continue
        path, n = r["cite"].rsplit(":", 1)
        lines, n = files[path], int(n)
        if not 1 <= n <= len(lines):
            out.append(f"{rid}: cites {path}:{n}, past the end")
            continue
        line = lines[n - 1]
        if not re.search(rf"(?<![\w-]){re.escape(rid)}(?![\w-])", line):
            out.append(f"{rid}: {path}:{n} does not name it: {line[:70]!r}")
        tier2 = _section(lines, "### Tier 2: parked", "## 4. ")
        dropped = _section(lines, "### 9.4 Dropped at merge", "### 9.5 ")
        ok = {"killed": "killed" in line.lower(),
              "parked": "PARKED" in line or n in tier2,
              "dropped": n in dropped,
              "gate": "P0-1" in line}[st]
        if not ok:
            out.append(f"{rid}: {path}:{n} does not carry status {st!r}")
    return out


def test_ledger_matches_the_record():
    assert problems() == []


def test_ledger_counts():
    doc, _ = _load()
    c = Counter(r["status"] for r in doc["rows"])
    assert c == {"killed": 18, "parked": 8, "dropped": 4, "gate": 1}
    assert doc["tier1"] == 0


def test_a_broken_row_is_caught(tmp_path):
    doc = json.loads(LEDGER.read_text(encoding="utf-8"))
    for mutate in ("cite", "status", "dup", "origin"):
        d = json.loads(json.dumps(doc))
        if mutate == "cite":
            d["rows"][0]["cite"] = d["rows"][1]["cite"]
        elif mutate == "status":
            k = next(i for i, r in enumerate(d["rows"]) if r["status"] == "killed")
            d["rows"][k]["status"] = "parked"
        elif mutate == "dup":
            d["rows"].append(dict(d["rows"][0]))
        else:
            d["origin"] = "real"
        p = tmp_path / f"{mutate}.json"
        p.write_text(json.dumps(d), encoding="utf-8")
        assert problems(p), mutate
