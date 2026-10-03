"""EXP-M1b: how often does the live basket gate name a pairing when there is no taste signal?

Plan: LAB-PROGRAM.md section 10.7. Target I-1 (instrument test, synthetic, never a taste claim).

Data: SIM-1 (sim1.py), re-dealt R times. Each re-deal keeps every day's sold lines and covers,
and changes only the shuffle, so no pair of items is ever chosen together.

Volumes (fixed before the run):
- Q92     every check of the quarter: 5,579 checks / 92 days (the program's figure);
- M30     the first 30 days, a house's first month;
- CAP1000 what the gate can read if the 1,000-row API cap applies: the query has no
          .range() or .order() (insight-generator.service.ts, pos_checks select) and
          supabase/config.toml sets max_rows = 1000. The production setting is NOT
          verified (no production reads). Rows: the first 1,000 checks of the last 90 days,
          in feed order, an assumption about unordered row order.

Nulls: "dealt" (gen.py's per-day deal, primary) and "pooled" (every line of the quarter
shuffled across days first; a diagnostic that removes day-to-day menu changes, so the
p-value can be checked against a fully exchangeable deal).

Gate variants: "shipped" is the live rule. Candidate fixes, measured as candidates only:
- "bh"       Benjamini-Hochberg q = 0.10 over every tested pair (count >= 3), then lift > 1.3;
- "support"  the shipped rule over pairs on >= 1% of checks;
- "holdout"  the shipped rule on even days, kept only if the pair passes on odd days.

Decision number (10.7): Wilson lower bound of P(>= 1 emission | null) > 0.05 on the primary
cell (dealt, Q92, shipped) -> file the OD candidate.
"""

from __future__ import annotations

import hashlib
import json
import math
import os
from collections import Counter
from concurrent.futures import ProcessPoolExecutor

import numpy as np

from . import sim1
from .basket_gate import Run, holdout, transactions_from_checks
from .evaluation import evaluate
from .provenance import LAB_ROOT, DatasetCard, sha256_of, upsert

SEED = 20261002
VERSION = "1"
OUT = LAB_ROOT / "results" / "m1b" / f"basket_gate_null.v{VERSION}.json"
NULLS = ("dealt", "pooled")
VOLUMES = ("Q92", "M30", "CAP1000")
GATES = ("shipped", "bh", "support", "holdout")
BH_Q, MIN_SUPPORT, CAP = 0.10, 0.01, 1000
BUCKETS = ((0, 3), (3, 10), (10, 30), (30, float("inf")))  # by E[both] = na*nb/n
PRIMARY = ("dealt", "Q92", "shipped")
SIM_CARD, REDEAL_CARD = "tuzlu_sim_v1", "tuzlu_redeal_m1b_v1"

_INPUTS: dict | None = None
_CATEGORY: dict | None = None


def wilson(k: int, n: int, z: float = 1.959963984540054) -> list[float]:
    if n == 0:
        return [0.0, 1.0]
    p = k / n
    c = (p + z * z / (2 * n)) / (1 + z * z / n)
    h = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / (1 + z * z / n)
    return [round(c - h, 4), round(c + h, 4)]


def _select(checks: list[dict], days: list[str], volume: str) -> list[dict]:
    if volume == "Q92":
        return checks
    if volume == "M30":
        keep = set(days[:30])
        return [c for c in checks if c["day"] in keep]
    keep = set(days[-90:])
    return [c for c in checks if c["day"] in keep][:CAP]


def _init() -> None:
    global _INPUTS, _CATEGORY
    _INPUTS = sim1.regenerate()
    _CATEGORY = {v["name"]: v["category"] for v in _INPUTS["items"].values()}


def _validity(run: Run) -> list[list[int]]:
    """Per E[both] bucket: tested pairs, p < 0.1, p < 0.1 with lift > 1, p < 0.1 with lift < 1.

    A valid two-sided test puts about 5% in each direction. The gate only acts on lift > 1.
    """
    sig = run.p < 0.1
    out = []
    for lo, hi in BUCKETS:
        m = (run.expected >= lo) & (run.expected < hi)
        out.append([int(m.sum()), int((m & sig).sum()), int((m & sig & (run.lift > 1)).sum()),
                    int((m & sig & (run.lift < 1)).sum())])
    return out


def _validity_table(rows: list) -> list[dict]:
    tot = np.sum(rows, axis=0)
    return [{"expected_both": f"{lo}-{hi}" if hi != float("inf") else f"{lo}+", "tested": int(t),
             "frac_p_lt_0.10": round(float(a / t), 4) if t else None,
             "frac_p_lt_0.10_lift_gt_1": round(float(up / t), 4) if t else None,
             "frac_p_lt_0.10_lift_lt_1": round(float(dn / t), 4) if t else None}
            for (lo, hi), (t, a, up, dn) in zip(BUCKETS, tot)]


def _cell(checks: list[dict]) -> dict:
    tx = transactions_from_checks(checks)
    run = Run(tx)
    days = sorted({c["day"] for c in checks})
    even = set(days[0::2])
    a = transactions_from_checks([c for c in checks if c["day"] in even])
    b = transactions_from_checks([c for c in checks if c["day"] not in even])
    hits = {"shipped": run.shipped(), "support": run.shipped(min_support=MIN_SUPPORT), "holdout": holdout(a, b)}
    bh = run.bh(BH_Q)
    # Diagnostic: the same on checks of one size only (the modal distinct-item count), to see
    # whether basket-size differences are what breaks the p-value.
    mode = Counter(len(set(t)) for t in tx).most_common(1)[0][0]
    one = Run([t for t in tx if len(set(t)) == mode])
    ship = hits["shipped"]
    return {"n_tx": len(tx), "tested": int(len(run.p)), "qualifying": run.qualifying(), "pv": _validity(run),
            "pv_one_size": [mode, _validity(one)],
            "emit": {g: bool(hits[g]) for g in hits} | {"bh": bool(bh)}, "bh_n": len(bh),
            "pair": [ship["a"], ship["b"], ship["count"], round(ship["lift"], 3)] if ship else None,
            "picks": {g: [hits[g]["a"], hits[g]["b"]] if hits[g] else None for g in hits},
            "wine": bool(ship) and "wine" in (_CATEGORY.get(ship["a"]), _CATEGORY.get(ship["b"]))}


def _one(r: int) -> dict:
    out = {}
    days = [d["date"] for d in _INPUTS["days"]]
    for null in NULLS:
        checks = sim1.deal(_INPUTS, sim1.redeal_prefix(SEED, r), pooled=null == "pooled")
        for vol in VOLUMES:
            out[f"{null}/{vol}"] = _cell(_select(checks, days, vol))
    return out


def _cards(manifest_sha: str, runs: int) -> None:
    m = sim1.manifest()
    upsert(DatasetCard(
        dataset_id=SIM_CARD, title="Tuzlu Rüzgar owner-quarter sim: gen.py and its inputs (SIM-1)",
        origin="synthetic", generator="simulator",
        source="Copied 2026-10-02 from the ephemeral scratch of the owner-quarter sim session (05c659bb): "
               "run/gen.py, venue/quarter-ledger.json, venue/menu-beverage.json, venue/menu-food.json, "
               "run/w01-pars-count.json -> data/sim/tuzlu_v1/ (sha256 of each original in manifest.json)",
        licence="internal (written by a Mudavym session)", licence_class="internal", version="tuzlu_v1",
        n_records=m["realised_feed"]["checks"], sha256=manifest_sha, seed=20260701,
        notes="Fictional venue. gen.py deals each day's lines to checks after one shuffle "
              "(random.Random('tr-' + date)), so items are never chosen together: taste-blind. "
              "Ledger seed 20260701. I-1 only (instrument test); never a taste claim.",
    ))
    upsert(DatasetCard(
        dataset_id=REDEAL_CARD, title=f"SIM-1 re-dealt {runs} times for EXP-M1b",
        origin="synthetic", generator="simulator", source="python -m flavorlab m1b (flavorlab/sim1.py deal)",
        licence="internal", licence_class="internal", version=f"m1b-v{VERSION}", n_records=runs, seed=SEED,
        parents=[SIM_CARD],
        notes="Re-deal r shuffles day d with random.Random(f'm1b-20261002-{r}-' + d); the pooled null shuffles "
              "all lines first with random.Random(f'm1b-20261002-{r}-pooled'). Item counts per day unchanged.",
    ))


def run(runs: int = 1000, workers: int | None = None) -> dict:
    manifest_sha = sha256_of(sim1.SIM_DIR / "manifest.json")
    _init()
    realised = sim1.deal(_INPUTS, sim1.SEED_REALISED)
    realised_cell = _cell(realised)
    with ProcessPoolExecutor(max_workers=workers or max(1, (os.cpu_count() or 2) - 2), initializer=_init) as ex:
        per_run = list(ex.map(_one, range(runs), chunksize=20))
    _cards(manifest_sha, runs)
    cells = {}
    for key in per_run[0]:
        rows = [r[key] for r in per_run]
        counts = [r["pair"][2] for r in rows if r["pair"]]
        cells[key] = {
            "n_tx_mean": round(float(np.mean([r["n_tx"] for r in rows])), 1),
            "tested_pairs_mean": round(float(np.mean([r["tested"] for r in rows])), 1),
            "qualifying_pairs_mean": round(float(np.mean([r["qualifying"] for r in rows])), 1),
            "gates": {g: {"runs_emitting": int(sum(r["emit"][g] for r in rows)),
                          "p_emit": round(float(np.mean([r["emit"][g] for r in rows])), 4),
                          "wilson95": wilson(int(sum(r["emit"][g] for r in rows)), len(rows))} for g in GATES},
            "bh_emissions_mean": round(float(np.mean([r["bh_n"] for r in rows])), 3),
            "p_validity": _validity_table([r["pv"] for r in rows]),
            "p_validity_one_size": {"modal_size": Counter(r["pv_one_size"][0] for r in rows).most_common(1)[0][0],
                                    "by_expected": _validity_table([r["pv_one_size"][1] for r in rows])},
            "shipped_pair_count_quantiles": ([float(x) for x in np.percentile(counts, [10, 50, 90])] if counts else None),
            "shipped_wine_share": round(sum(r["wine"] for r in rows) / max(1, len(counts)), 3),
            "top_pairs": {g: [[a, b, n] for (a, b), n in
                              Counter(tuple(r["picks"][g]) for r in rows if r["picks"][g]).most_common(8)]
                          for g in ("shipped", "support", "holdout")},
        }
    split_sha = hashlib.sha256(json.dumps({"manifest": manifest_sha, "seed": SEED, "runs": runs}).encode()).hexdigest()
    for key, c in cells.items():
        for g in GATES:
            emits = [r[key]["emit"][g] for r in per_run]
            evaluate(target="I-1", label_card=REDEAL_CARD, feature_cards=[SIM_CARD], y_true=[False] * runs,
                     y_pred=emits, metric=lambda t, p: float(np.mean(np.asarray(p) != np.asarray(t))),
                     split_id=f"sim1_redeal_m1b_v{VERSION}", split_sha256=split_sha, partition=f"{key}/{g}",
                     instrument_test=True)
    lb = cells["/".join(PRIMARY[:2])]["gates"][PRIMARY[2]]["wilson95"][0]
    report = {
        "experiment": "EXP-M1b", "target": "I-1", "version": VERSION, "runs": runs, "seed": SEED,
        "data": {"sim_card": SIM_CARD, "redeal_card": REDEAL_CARD, "manifest_sha256": manifest_sha},
        "gate": "insight-generator.service.ts 'Basket affinity.': >= 10 transactions, pairAssociations(minCount 3, "
                "maxPairs 3), first pair with lift > 1.3 and p < 0.1; ported in basket_gate.py, parity with the TS "
                "in tests/fixtures/basket_gate_golden.json",
        "candidate_fixes": {"bh_q": BH_Q, "min_support": MIN_SUPPORT, "holdout": "even days -> odd days"},
        "realised_feed": {"emit": realised_cell["emit"], "pair": realised_cell["pair"], "n_tx": realised_cell["n_tx"],
                          "tested": realised_cell["tested"], "qualifying": realised_cell["qualifying"]},
        "cells": cells,
        # one character per re-deal, r = 0..runs-1: "1" if the gate named a pair (for re-checking any cell)
        "per_run_emits": {f"{key}/{g}": "".join("1" if r[key]["emit"][g] else "0" for r in per_run)
                          for key in per_run[0] for g in GATES},
        "decision": {"cell": "/".join(PRIMARY), "wilson_lb": lb, "threshold": 0.05,
                     "file_od_candidate": lb > 0.05},
        "caveats": ["CAP1000 assumes the production API max_rows is 1000 and unordered rows come in feed order; "
                    "neither is verified.",
                    "Q92 uses all 92 days; the live query reads the last 90.",
                    "The sim's day-to-day menu changes (autumn dishes, a September cocktail) are kept in 'dealt'; "
                    "'pooled' removes them."],
    }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n")
    return {"out": str(OUT.relative_to(LAB_ROOT)), "decision": report["decision"],
            "p_emit": {k: c["gates"]["shipped"]["p_emit"] for k, c in cells.items()}}
