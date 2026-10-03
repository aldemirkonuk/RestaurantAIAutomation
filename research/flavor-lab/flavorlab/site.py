"""Build the research page (site/build/index.html) from the lab's own outputs.

Every number on the page is read from a result file, the registry or the
processed vectors, never typed by hand, so the page cannot drift from the runs.
"""

from __future__ import annotations

import json
import subprocess
from datetime import datetime, timezone
from pathlib import Path

from .provenance import LAB_ROOT, load_registry
from .space import AROMA_FAMILIES, SCALAR_DIMS

SITE = LAB_ROOT / "site"
EXAMPLES = ("menu_corpus:69", "menu_corpus:155", "menu_corpus:0")  # known red, known sparkling, unknown
REPRO = """cd research/flavor-lab
python -m flavorlab adapt-wine-corpus      # EXP-0001
python -m flavorlab exp-uci-quality        # EXP-0002
python -m flavorlab exp-fwp-shortcut       # EXP-0003
python -m flavorlab build-site             # this page
pytest -q"""


def _examples(processed: Path, corpus: Path) -> list[dict]:
    rows = {}
    with open(processed / "wine_vectors_menu_corpus.v1.0.0.jsonl") as fh:
        for line in fh:
            r = json.loads(line)
            if r["item_id"] in EXAMPLES:
                rows[r["item_id"]] = r
    src = json.loads(corpus.read_text())
    out = []
    for k in EXAMPLES:
        r, i = rows[k], int(k.split(":")[1])
        e, x = src[i]["enrichment"], src[i]["extracted"]
        out.append({
            "id": k,
            "menu_line": {f: x.get(f) for f in ("name", "producer", "vintage", "category")},
            "llm": {f: e.get(f) for f in ("knowledge", "body", "sweetness", "acidity", "tannins", "alcohol_pct",
                                          "primary_aromas", "secondary_aromas", "tertiary_aromas")},
            "values": {d: r[d] for d in SCALAR_DIMS},
            "conf": {d: r[f"{d}_conf"] for d in SCALAR_DIMS},
            "aromas": {f: r[f"aroma_{f}"] for f in AROMA_FAMILIES},
            "proposed": r["extras"].get("aroma_proposed", {}),
        })
    return out


def _test_count() -> int:
    out = subprocess.run(["python3", "-m", "pytest", "-q", "--co"], cwd=LAB_ROOT, capture_output=True, text=True).stdout
    return sum(1 for ln in out.splitlines() if "::" in ln)


def build(corpus: Path) -> Path:
    processed = LAB_ROOT / "data" / "processed"
    report = json.loads((processed / "wine_vectors_menu_corpus.v1.0.0.report.json").read_text())
    exp2 = json.loads((LAB_ROOT / "results" / "phase1" / "uci_quality.v1.0.0.json").read_text())
    exp3 = json.loads((LAB_ROOT / "results" / "phase1" / "fwp_shortcut.v1.0.0.json").read_text())
    branch = subprocess.run(["git", "-C", str(LAB_ROOT), "branch", "--show-current"], capture_output=True,
                            text=True).stdout.strip()
    now = datetime.now(timezone.utc).astimezone()  # local date: the founder reads it
    data = {
        "meta": {"tests": _test_count(), "updated": now.strftime("%-d %b %Y"), "built": now.strftime("%Y-%m-%d %H:%M %Z"),
                 "branch": branch, "repro": REPRO},
        "report": {k: report[k] for k in ("records", "wine", "not_wine", "knowledge", "aroma_mass_contract",
                                          "aroma_mass_proposed")},
        "exp2": {"colours": exp2["colours"], "transfer": exp2["transfer"]},
        "exp3": {k: exp3[k] for k in ("n_rows", "positive_rate", "recipe_purity", "wine_purity", "graph", "shortcuts",
                                      "best_llm")},
        "examples": _examples(processed, corpus),
        "registry": [{k: getattr(c, k) for k in ("dataset_id", "origin", "generator", "licence_class", "n_records")}
                     for c in load_registry().values()],
    }
    html = (SITE / "template.html").read_text().replace("__DATA__", json.dumps(data, ensure_ascii=False))
    out = SITE / "build" / "index.html"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(html)
    return out
