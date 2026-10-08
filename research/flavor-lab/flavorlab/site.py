"""Build the research page (site/build/index.html) from the lab's own outputs.

Every number on the page is read from a result file, the registry or the
processed vectors, never typed by hand, so the page cannot drift from the runs.
"""

from __future__ import annotations

import json
import subprocess
from datetime import datetime, timezone
from pathlib import Path

from .adapters.wine_library import WINE_ADAPTER_VERSION
from .provenance import LAB_ROOT, load_registry
from .space import AROMA_FAMILIES, SCALAR_DIMS, FlavorVector

SITE = LAB_ROOT / "site"
EXAMPLES = ("menu_corpus:69", "menu_corpus:155", "menu_corpus:0")  # known red, known sparkling, unknown
REPRO = """cd research/flavor-lab
python -m flavorlab adapt-wine-corpus      # EXP-0001
python -m flavorlab exp-uci-quality        # EXP-0002
python -m flavorlab exp-fwp-shortcut       # EXP-0003
python -m flavorlab m0-alko                # EXP-0005 (F1 with Alko's acidity)
OMP_NUM_THREADS=1 python -m flavorlab m1b --runs 1000   # EXP-M1b (synthetic)
python -m flavorlab build-site             # this page
pytest -q"""


def _examples(processed: Path, corpus: Path) -> list[dict]:
    rows = {}
    with open(processed / f"wine_vectors_menu_corpus.v{WINE_ADAPTER_VERSION}.jsonl") as fh:
        for line in fh:
            # Every row goes through the schema gate, so a stale or hand-edited file fails the build.
            v = FlavorVector.from_record(json.loads(line))
            if v.item_id in EXAMPLES:
                rows[v.item_id] = v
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
            "values": {d: r.values[d] for d in SCALAR_DIMS},
            "conf": {d: r.conf[d] for d in SCALAR_DIMS},
            "basis": {d: r.basis[d] for d in SCALAR_DIMS},
            "abv": r.extras.get("abv"),
            "aromas": {f: r.aromas[f] for f in AROMA_FAMILIES},
            "proposed": r.extras.get("aroma_proposed", {}),
        })
    return out


def _f1() -> dict:
    """F1 (EU sugar term) on dev only: v2 and the Alko-acidity arm (ADR 0263 rulings 22-23)."""
    m0 = LAB_ROOT / "results" / "m0"
    val = json.loads((m0 / "wfc_label_validation.v2.json").read_text())
    alko = json.loads((m0 / "alko_acidity_check.v1.json").read_text())
    split = json.loads((LAB_ROOT / "splits" / f"{val['split']}.json").read_text())
    arms = {"v2": "baselines_dev.v2.json", "with": "baselines_dev_alko_with.v1.json"}
    base = {}
    for arm, f in arms.items():
        b = json.loads((m0 / f).read_text())["fields"]["f1"]
        base[arm] = {c: {"n": v["n_dev"], "classes": v["classes"], "ba": v["best"]["balanced_accuracy"],
                         "ci": v["best"]["ci95"], "rung": v["best"]["rung"],
                         "chance": next(x["balanced_accuracy"] for x in v["variants"]
                                        if x["rung"] == "L0" and x["rule"] == "argmax")}
                     for c, v in b.items()}
    w = alko["arm_with"]
    return {"split": split["split_id"], "counts": split["counts"], "n_dev_still": val["n_dev_still"],
            "n_excluded": val["n_excluded"], "match": alko["match"], "snapshots": alko["snapshots"],
            "with": {k: w[k] for k in ("n_labelled", "overridden", "changed_from_v2", "changed",
                                       "added_where_v2_excluded", "added_classes")},
            "base": base}


def _test_count() -> int:
    out = subprocess.run(["python3", "-m", "pytest", "-q", "--co"], cwd=LAB_ROOT, capture_output=True, text=True).stdout
    return sum(1 for ln in out.splitlines() if "::" in ln)


def build(corpus: Path) -> Path:
    processed = LAB_ROOT / "data" / "processed"
    report = json.loads((processed / f"wine_vectors_menu_corpus.v{WINE_ADAPTER_VERSION}.report.json").read_text())
    m1b = json.loads((LAB_ROOT / "results" / "m1b" / "basket_gate_null.v1.json").read_text())
    exp2 = json.loads((LAB_ROOT / "results" / "phase1" / "uci_quality.v1.0.0.json").read_text())
    exp3 = json.loads((LAB_ROOT / "results" / "phase1" / "fwp_shortcut.v1.0.0.json").read_text())
    branch = subprocess.run(["git", "-C", str(LAB_ROOT), "branch", "--show-current"], capture_output=True,
                            text=True).stdout.strip()
    now = datetime.now(timezone.utc).astimezone()  # local date: the founder reads it
    data = {
        "meta": {"tests": _test_count(), "updated": now.strftime("%-d %b %Y"), "built": now.strftime("%Y-%m-%d %H:%M %Z"),
                 "branch": branch, "repro": REPRO},
        "dims": list(SCALAR_DIMS),
        "report": {k: report[k] for k in ("records", "wine", "not_wine", "knowledge", "aroma_mass_contract",
                                          "aroma_mass_proposed", "basis_by_dim")},
        "m1b": {"runs": m1b["runs"], "seed": m1b["seed"], "decision": m1b["decision"], "caveats": m1b["caveats"],
                "cells": {k: {"n_tx": v["n_tx_mean"], "gates": {g: {"p": x["p_emit"], "ci": x["wilson95"]}
                                                               for g, x in v["gates"].items()},
                              "rare_p": v["p_validity"][0]["frac_p_lt_0.10"]}
                          for k, v in m1b["cells"].items()}},
        "exp2": {"colours": exp2["colours"], "transfer": exp2["transfer"]},
        "exp3": {k: exp3[k] for k in ("n_rows", "positive_rate", "recipe_purity", "wine_purity", "graph", "shortcuts",
                                      "best_llm")},
        "f1": _f1(),
        # A hand summary of the judged record; tests/test_value_ledger.py re-reads every cited line.
        "value": json.loads((LAB_ROOT / "results" / "value" / "ledger.v1.json").read_text()),
        "examples": _examples(processed, corpus),
        "registry": [{k: getattr(c, k) for k in ("dataset_id", "origin", "generator", "licence_class", "n_records")}
                     for c in load_registry().values()],
    }
    html = (SITE / "template.html").read_text().replace("__DATA__", json.dumps(data, ensure_ascii=False))
    out = SITE / "build" / "index.html"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(html)
    return out
