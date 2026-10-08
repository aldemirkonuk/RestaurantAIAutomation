"""The decision-rule executor (harness Phase C, ADR 0263 ruling 30).

The checker runs a pre-registration's decision rule itself and compares its verdict with
the one claimed in prose or in a result file, so "win" can only be written when the rule
says win (harness.md, claim kind 4).

The one rule today is `paired_cluster_bootstrap`:
- skill = metric(contender) - metric(baseline), on the same rows;
- every bootstrap draw resamples whole clusters (producers), once, and scores every
  contender and the baseline on that same draw, so the comparison is paired;
- one-sided p = (1 + #{draws with skill <= margin}) / (n_boot + 1);
- Holm step-down over the contenders at `alpha`: a contender passes only when Holm rejects.
The lower bound printed beside each contender is the Bonferroni-level (alpha / m) percentile
of the skill draws; it describes, it does not decide.

Inputs are refused when a prediction column is not declared in the block (an analysis
nobody pre-registered) or a declared one is missing, or when the rows hold NaN.
"""

from __future__ import annotations

import hashlib
import json
from pathlib import Path

import numpy as np
import pandas as pd
from scipy.stats import spearmanr
from sklearn.metrics import balanced_accuracy_score

from .prereg import parse_block, validate_block

Y_COL, CLUSTER_COL = "y_true", "cluster"
NUMBERS = ("point", "skill", "p_one_sided", "lower_bound_bonferroni")
MAX_DEGENERATE = 0.01  # share of draws where a metric is undefined (e.g. a constant column) before refusing


class DecisionError(ValueError):
    pass


def _spearman(y, p) -> float:
    return float(spearmanr(y, p).statistic)


METRICS = {"spearman": _spearman, "balanced_accuracy": lambda y, p: float(balanced_accuracy_score(y, p))}


def holm(pvalues: dict[str, float], alpha: float) -> dict[str, bool]:
    order = sorted(pvalues, key=lambda k: (pvalues[k], k))
    m, out, stopped = len(order), {}, False
    for i, k in enumerate(order):
        stopped = stopped or pvalues[k] > alpha / (m - i)
        out[k] = not stopped
    return out


def decide(block: dict, frame: pd.DataFrame) -> dict:
    problems = validate_block(block)
    if problems:
        raise DecisionError("; ".join(problems))
    declared = [block["baseline"], *block["contenders"]]
    columns = set(frame.columns) - {Y_COL, CLUSTER_COL}
    if {Y_COL, CLUSTER_COL} - set(frame.columns):
        raise DecisionError(f"predictions need columns {Y_COL!r} and {CLUSTER_COL!r}")
    if set(declared) - columns:
        raise DecisionError(f"declared but missing: {sorted(set(declared) - columns)}")
    if columns - set(declared):
        raise DecisionError(f"undeclared prediction columns: {sorted(columns - set(declared))}")
    if frame[[Y_COL, CLUSTER_COL, *declared]].isna().any().any():
        raise DecisionError("predictions hold NaN; a missing prediction must be decided before the run, not dropped")

    d, metric = block["decision"], METRICS[block["primary_metric"]]
    y = frame[Y_COL].to_numpy()
    preds = {k: frame[k].to_numpy() for k in declared}
    point = {k: metric(y, v) for k, v in preds.items()}
    if any(np.isnan(v) for v in point.values()):
        raise DecisionError(f"the primary metric is undefined on the full rows: {point}")

    clusters = frame[CLUSTER_COL].to_numpy()
    index = {c: np.flatnonzero(clusters == c) for c in pd.unique(clusters)}
    keys = list(index)
    rng = np.random.default_rng(d["seed"])
    skills = {k: [] for k in block["contenders"]}
    degenerate = 0
    for _ in range(d["n_boot"]):
        ix = np.concatenate([index[keys[j]] for j in rng.choice(len(keys), len(keys))])
        base = metric(y[ix], preds[block["baseline"]][ix])
        draw = {k: metric(y[ix], preds[k][ix]) - base for k in block["contenders"]}
        if np.isnan(base) or any(np.isnan(v) for v in draw.values()):
            degenerate += 1
            continue
        for k, v in draw.items():
            skills[k].append(v)
    if degenerate > MAX_DEGENERATE * d["n_boot"]:
        raise DecisionError(f"{degenerate} of {d['n_boot']} draws left the metric undefined")

    m = len(block["contenders"])
    pvals = {k: (1 + sum(s <= d["margin"] for s in skills[k])) / (len(skills[k]) + 1) for k in block["contenders"]}
    passed = holm(pvals, d["alpha"])
    rows = {k: {"point": round(point[k], 6), "skill": round(point[k] - point[block["baseline"]], 6),
                "p_one_sided": round(pvals[k], 6),
                "lower_bound_bonferroni": round(float(np.percentile(skills[k], 100 * d["alpha"] / m)), 6),
                "verdict": "pass" if passed[k] else "fail"} for k in block["contenders"]}
    return {"prereg_id": block["prereg_id"], "primary_metric": block["primary_metric"],
            "baseline": {"id": block["baseline"], "point": round(point[block["baseline"]], 6)},
            "contenders": rows, "verdict": "pass" if any(passed.values()) else "fail",
            "n_rows": int(len(frame)), "n_clusters": len(keys), "n_boot": d["n_boot"],
            "degenerate_draws": degenerate, "rule": d["rule"], "alpha": d["alpha"], "margin": d["margin"]}


def check_claim(decision: dict, claim: dict) -> list[str]:
    """Differences between the executor's result and a claimed one; empty means they agree.

    Verdicts must be present and equal. Numbers (each contender's NUMBERS and the baseline point) are
    compared exactly wherever the claim states them, since the executor is deterministic for a seed.
    """
    out = []
    if claim.get("verdict") != decision["verdict"]:
        out.append(f"overall: claimed {claim.get('verdict')!r}, the rule gives {decision['verdict']!r}")
    for k, row in decision["contenders"].items():
        got = claim.get("contenders", {}).get(k, {}).get("verdict")
        if got != row["verdict"]:
            out.append(f"{k}: claimed {got!r}, the rule gives {row['verdict']!r}")
    for k in set(claim.get("contenders", {})) - set(decision["contenders"]):
        out.append(f"{k}: claimed, but not a declared contender")
    for k, row in decision["contenders"].items():
        for field in NUMBERS:
            got = claim.get("contenders", {}).get(k, {}).get(field)
            if got is not None and got != row[field]:
                out.append(f"{k}.{field}: claimed {got!r}, the rule gives {row[field]!r}")
    base = claim.get("baseline", {}).get("point")
    if base is not None and base != decision["baseline"]["point"]:
        out.append(f"baseline.point: claimed {base!r}, the rule gives {decision['baseline']['point']!r}")
    return out


def _sha(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def decide_files(prereg: Path, predictions: Path) -> dict:
    """Run the block's rule on a predictions CSV; the record names both files' sha256."""
    block = parse_block(prereg.read_text())
    out = decide(block, pd.read_csv(predictions, float_precision="round_trip"))
    return {**out, "prereg_sha256": _sha(prereg), "predictions_sha256": _sha(predictions)}


def verify_record(record_path: Path, prereg: Path, predictions: Path) -> list[str]:
    """Re-run the rule and compare with a stored record: same file bytes, same verdicts, same numbers."""
    record = json.loads(record_path.read_text())
    problems = []
    for name, path in (("prereg", prereg), ("predictions", predictions)):
        if record.get(f"{name}_sha256") != _sha(path):
            problems.append(f"{name}: {path} is not the file the record was made from")
    return problems + check_claim(decide_files(prereg, predictions), record)
