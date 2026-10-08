"""EXP-S1: does identity (grape, region) beat wine type at predicting stated sugar, on menu inputs?

ADR 0263 ruling 30; the design is docs/evidence/routes/judge.md section 3. The answer key is
Alko's stated sugar in g/l (sommbench_wfc, real, eval-only under ruling 11). The target is
log1p(sugar); Spearman is rank-only, so the log changes no Spearman value and is kept only so
the rungs average on a sensible scale.

Rungs, all shrinkage means of log1p sugar fitted on dev rows:
- L0t  the type mean (the baseline);
- L1g  type -> first stated grape, shrunk to the type mean by alpha;
- L1r  type -> first stated region, likewise;
- L1gr L0t + (L1g - L0t) + (L1r - L0t): grape and region as additive main effects.
A contender sees a grape or a region only where the C-menu mask (wfc_cmenu_mask_v1) shows it;
an unseen or unknown cell falls back to its type.

What touches test rows, exactly: `wfc.labels()` reads every row, as M0 does. `dev()` selects
dev rows before computing any figure; its only test-side input is the count of test producer
groups (structural, from the split manifest), used to size the power resamples. `test_predictions`
and `run_test` touch test rows, and only `run_test` scores them, through `evaluate()`, which
refuses before opening unless the tree is clean, every input is pinned and the
pre-registration is committed with a valid block. Nothing in this module opens a test unless
`run_test` is called.
"""

from __future__ import annotations

import json
import shutil
import tempfile
from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.model_selection import GroupKFold

from . import m0, wfc
from .decide import CLUSTER_COL, Y_COL, decide, decide_files, holm
from .evaluation import evaluate
from .prereg import parse_block
from .provenance import LAB_ROOT
from .splits import load_split, partition_mask

ALPHAS = (1, 3, 10, 30)
RUNGS = ("L0t", "L1g", "L1r", "L1gr")
LABEL_CARD = "sommbench_wfc"
TARGET = "S1"
DEV_REPORT = LAB_ROOT / "results" / "s1" / "dev_ladder.v1.json"
POWER_SIMS = 100
# Chosen by dev() out-of-fold (results/s1/dev_ladder.v1.json, "alpha_frozen"); the test uses these and only these.
ALPHA_FROZEN = {"L1g": 1, "L1r": 1}


def frame() -> tuple[pd.DataFrame, dict]:
    """Every row with its partition, the stated grape/region, and what C-menu shows."""
    raw = wfc.load()
    lab = wfc.labels(raw)
    manifest = load_split(m0.SPLIT_ID, m0._source_sha())
    mask = json.loads((LAB_ROOT / "splits" / f"{m0.MASK_ID}.json").read_text())

    def first(xs):
        return xs[0].strip().lower() if xs is not None and len(xs) else None

    f = pd.DataFrame({"url": lab["url"], "type": lab["type"], "group": lab["group"],
                      "y": np.log1p(lab["sugar_gl"].astype(float)),
                      "grape": raw["grapes"].map(first), "region": raw["region"].map(first)})
    f["dev"] = partition_mask(manifest, f["url"], "dev")
    f["grape_seen"] = [g if mask["rows"][u]["grape"] else None for u, g in zip(f["url"], f["grape"])]
    f["region_seen"] = [r if mask["rows"][u]["region"] else None for u, r in zip(f["url"], f["region"])]
    return f, {"split_sha256": manifest["sha256"], "mask_sha256": mask["sha256"]}


class Rungs:
    """Fitted on training rows (stated grape/region); predicts from what a contender may see."""

    def __init__(self, train: pd.DataFrame, alpha: dict[str, float]):
        self.alpha = alpha
        self.type_mean = train.groupby("type")["y"].mean()
        self.overall = float(train["y"].mean())
        self.cells = {k: train.groupby(["type", k])["y"].agg(["sum", "count"]) for k in ("grape", "region")}

    def _type(self, t) -> float:
        return float(self.type_mean.get(t, self.overall))

    def _cell(self, key: str, t, v, alpha: float) -> float:
        base = self._type(t)
        if v is None or (t, v) not in self.cells[key].index:
            return base
        s, n = self.cells[key].loc[(t, v)]
        return float((s + alpha * base) / (n + alpha))

    def predict(self, rows: pd.DataFrame, grape_col: str = "grape_seen", region_col: str = "region_seen") -> pd.DataFrame:
        t = rows["type"].to_numpy()
        l0 = np.array([self._type(x) for x in t])
        g = np.array([self._cell("grape", a, b, self.alpha["L1g"]) for a, b in zip(t, rows[grape_col])])
        r = np.array([self._cell("region", a, b, self.alpha["L1r"]) for a, b in zip(t, rows[region_col])])
        return pd.DataFrame({"L0t": l0, "L1g": g, "L1r": r, "L1gr": l0 + (g - l0) + (r - l0)}, index=rows.index)


def _oof(d: pd.DataFrame, alpha: dict[str, float], n_splits: int = 5) -> pd.DataFrame:
    out = pd.DataFrame(index=d.index, columns=list(RUNGS), dtype=float)
    for tr, te in GroupKFold(n_splits=n_splits).split(d, groups=d["group"]):
        out.iloc[te] = Rungs(d.iloc[tr], alpha).predict(d.iloc[te]).to_numpy()
    return out


def _block(contenders=("L1g", "L1r", "L1gr"), n_boot=1000, seed=m0.SEED, alpha=0.05, sha="0" * 64) -> dict:
    return {"prereg_id": "EXP-S1", "target": TARGET, "split_id": m0.SPLIT_ID, "split_sha256": sha,
            "partition": "test", "label_card": LABEL_CARD, "inputs": "C-menu", "primary_metric": "spearman",
            "baseline": "L0t", "contenders": list(contenders),
            "decision": {"rule": "paired_cluster_bootstrap", "n_boot": n_boot, "seed": seed, "alpha": alpha,
                         "multiplicity": "holm", "margin": 0.0},
            "analysis_code": {"module": "flavorlab.s1", "function": "run_test"}}


def _decision_frame(d: pd.DataFrame, preds: pd.DataFrame) -> pd.DataFrame:
    return pd.DataFrame({Y_COL: d["y"].to_numpy(), CLUSTER_COL: d["group"].to_numpy(),
                         **{k: preds[k].to_numpy() for k in RUNGS}})


def dev(power_sims: int = POWER_SIMS, write: bool = True) -> dict:
    """Dev only: pick each alpha out-of-fold, freeze it, and estimate the test's power by simulation."""
    f, shas = frame()
    d = f[f["dev"]].reset_index(drop=True)  # every figure below is computed from dev rows only
    grid = {}
    for a in ALPHAS:
        o = _oof(d, {"L1g": a, "L1r": a})
        grid[a] = {k: float(pd.Series(o[k]).corr(d["y"], method="spearman")) for k in ("L1g", "L1r")}
    alpha = {k: max(ALPHAS, key=lambda a: (grid[a][k], -a)) for k in ("L1g", "L1r")}
    oof = _oof(d, alpha)
    dev_decision = decide(_block(), _decision_frame(d, oof))

    # Power: draw test-sized sets of dev producers (with replacement) and run the same rule on each.
    n_test_groups = int(f.loc[~f["dev"], "group"].nunique())
    rng = np.random.default_rng(m0.SEED + 1)
    keys = d["group"].unique()
    rows_of = {g: np.flatnonzero(d["group"].to_numpy() == g) for g in keys}
    passes = {a: {k: 0 for k in ("L1g", "L1r", "L1gr")} | {"any": 0} for a in (0.05, 0.10)}
    for i in range(power_sims):
        pick = rng.choice(len(keys), n_test_groups)
        ix = np.concatenate([rows_of[keys[j]] for j in pick])
        sim = _decision_frame(d.iloc[ix], oof.iloc[ix])
        sim[CLUSTER_COL] = np.repeat(np.arange(n_test_groups), [len(rows_of[keys[j]]) for j in pick])
        out = decide(_block(seed=m0.SEED + 2 + i), sim)  # the draws do not depend on alpha; Holm is re-run per alpha
        pvals = {k: row["p_one_sided"] for k, row in out["contenders"].items()}
        for a in passes:
            verdicts = holm(pvals, a)
            for k, ok in verdicts.items():
                passes[a][k] += ok
            passes[a]["any"] += any(verdicts.values())
    report = {
        "experiment": "EXP-S1", "partition": "dev", "split": m0.SPLIT_ID, **shas, "mask": m0.MASK_ID,
        "n_dev": int(len(d)), "n_dev_groups": int(len(keys)), "n_test_groups": n_test_groups,
        "target": "log1p(stated sugar g/l); Spearman is rank-only, so the log changes no Spearman value",
        "alpha_grid_oof_spearman": {str(a): {k: round(v, 4) for k, v in g.items()} for a, g in grid.items()},
        "alpha_frozen": alpha,
        "oof_spearman": {k: round(float(pd.Series(oof[k]).corr(d["y"], method="spearman")), 4) for k in RUNGS},
        "dev_decision": dev_decision,
        "power": {"method": f"{power_sims} test-sized producer resamples of dev out-of-fold predictions "
                            "(with replacement), each judged by the same rule, n_boot 1000",
                  "sims": power_sims, "pass_rate": {str(a): {k: v / power_sims for k, v in p.items()}
                                                    for a, p in passes.items()},
                  "caveat": "dev alphas were chosen on these same rows, so this power is optimistic"},
        "note": "Dev only. The dev decision is descriptive: dev rows chose the alphas, so it is not a test.",
    }
    if write:
        DEV_REPORT.parent.mkdir(parents=True, exist_ok=True)
        DEV_REPORT.write_text(json.dumps(report, indent=2) + "\n")
    return report


def test_predictions(alpha: dict[str, float] = ALPHA_FROZEN) -> tuple[pd.DataFrame, dict]:
    """Rungs fitted on all dev rows, predicting test rows from C-menu inputs. Called only by run_test."""
    f, shas = frame()
    d, t = f[f["dev"]], f[~f["dev"]]
    return _decision_frame(t, Rungs(d, alpha).predict(t)), shas


class S1RunError(ValueError):
    pass


def block_matches_run(block: dict) -> list[str]:
    """What run_test does must be what the block declares; checked before anything is opened."""
    want = {"target": TARGET, "split_id": m0.SPLIT_ID, "label_card": LABEL_CARD, "inputs": "C-menu",
            "primary_metric": "spearman", "baseline": "L0t",
            "analysis_code": {"module": __name__, "function": "run_test"}}
    out = [f"block {k} is {block.get(k)!r}, run_test does {v!r}" for k, v in want.items() if block.get(k) != v]
    unknown = sorted(set(block.get("contenders", [])) - set(RUNGS[1:]))
    if unknown:
        out.append(f"block contenders {unknown} are not rungs run_test builds ({list(RUNGS[1:])})")
    return out


TEST_PREDICTIONS = LAB_ROOT / "results" / "s1" / "test_predictions.v1.csv"
DECISIONS = LAB_ROOT / "results" / "decisions"


def run_test(prereg: Path, *, predictions_out: Path = TEST_PREDICTIONS, decisions_dir: Path = DECISIONS) -> dict:
    """Open the S1 test once, through evaluate(): attestation, the committed block, then the block's rule.

    The predictions are written to a CSV and re-read, and the rule runs on the re-read frame, so the stored
    decision record (with both files' sha256) is exactly what `python -m flavorlab decide ... --record`
    re-checks. Nothing is written over: an existing output refuses the run before anything opens.
    """
    block = parse_block(prereg.read_text())
    problems = block_matches_run(block)
    record_path = decisions_dir / f"{block.get('prereg_id')}.json"
    problems += [f"{q} exists; a test output is never rewritten" for q in (predictions_out, record_path) if q.exists()]
    if problems:
        raise S1RunError("; ".join(problems))
    preds, shas = test_predictions(ALPHA_FROZEN)
    preds = preds[[Y_COL, CLUSTER_COL, block["baseline"], *block["contenders"]]]  # only what the block declares
    # The CSV is staged outside the lab: written inside it, it would make the tree dirty before attestation.
    with tempfile.TemporaryDirectory(prefix="flavorlab-s1-") as tmp:
        staged = Path(tmp) / predictions_out.name
        preds.to_csv(staged, index=False)
        splits = LAB_ROOT / "splits"
        reread = lambda _y, _frame: decide(block, pd.read_csv(staged, float_precision="round_trip"))
        out = evaluate(target=TARGET, label_card=LABEL_CARD, feature_cards=[], y_true=preds[Y_COL], y_pred=preds,
                       metric=reread, split_id=m0.SPLIT_ID, split_sha256=shas["split_sha256"], partition="test",
                       prereg=prereg, seed=m0.SEED,
                       input_files=[splits / f"{m0.SPLIT_ID}.json", splits / f"{m0.MASK_ID}.json"])
        predictions_out.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(staged, predictions_out)
    record = decide_files(prereg, predictions_out)
    if {k: v for k, v in record.items() if not k.endswith("_sha256")} != out["value"]:
        raise S1RunError("the decision on the re-read CSV differs from the one evaluate() logged")
    decisions_dir.mkdir(parents=True, exist_ok=True)
    record_path.write_text(json.dumps(record, indent=2) + "\n")
    return out
