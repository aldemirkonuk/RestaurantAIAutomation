"""EXP-0002: wine quality from lab chemistry, on real data (UCI, Cortez 2009).

Question: how much of an expert panel's quality score can be predicted at all,
and how much of that signal survives when the model sees only the three
chemistry values the flavor space holds (alcohol -> heat_spice, residual sugar
-> sweetness, fixed acidity and pH -> acidity)?

Protocol, fixed before any number was seen:
- Identical chemistry rows are one group (240 red / 937 white repeats); a group
  never straddles a split, so a model cannot score by remembering a row.
- 20% of groups per colour are a holdout, drawn once with SEED and touched only
  by the final evaluation. Model choice uses 5-fold group CV on the rest.
- Ladder: median (regression) / base rate (classification) -> linear -> GBM.
  No neural model: 1.6k-4.9k rows and 11 features do not justify one.
- Every holdout metric carries a 95% bootstrap interval (1,000 resamples).
"""

from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass
from pathlib import Path

import numpy as np
import pandas as pd
from scipy.stats import spearmanr
from sklearn.ensemble import HistGradientBoostingClassifier, HistGradientBoostingRegressor
from sklearn.linear_model import LogisticRegression, RidgeCV
from sklearn.metrics import brier_score_loss, roc_auc_score
from sklearn.model_selection import GroupKFold
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

from ..provenance import LAB_ROOT
from ..sources import fetch, raw_path

EXPERIMENT_VERSION = "1.0.0"
SEED = 20261002
GOOD = 7  # "good" = quality >= 7, the cut Cortez 2009 and most follow-ups use
FLAVOR_SPACE_FEATURES = ["alcohol", "residual sugar", "fixed acidity", "pH"]
N_BOOT = 1000


def load(colour: str) -> pd.DataFrame:
    fetch("uci_wine_quality")
    d = pd.read_csv(raw_path("uci_wine_quality", f"winequality-{colour}.csv"), sep=";")
    feats = d.drop(columns="quality")
    d["group"] = [hashlib.sha1(r.tobytes()).hexdigest()[:12] for r in feats.to_numpy()]
    return d


def holdout_split(groups: pd.Series, frac: float = 0.2, seed: int = SEED) -> np.ndarray:
    """Boolean mask: True for rows whose group is in the holdout."""
    uniq = np.array(sorted(groups.unique()))
    rng = np.random.default_rng(seed)
    held = set(rng.choice(uniq, size=int(round(frac * len(uniq))), replace=False))
    return groups.isin(held).to_numpy()


def ece(y: np.ndarray, p: np.ndarray, bins: int = 10) -> tuple[float, list[dict]]:
    """Expected calibration error with equal-width bins, plus the reliability table."""
    edges = np.linspace(0, 1, bins + 1)
    idx = np.clip(np.digitize(p, edges[1:-1]), 0, bins - 1)
    table, total = [], 0.0
    for b in range(bins):
        m = idx == b
        if not m.any():
            continue
        conf, freq = float(p[m].mean()), float(y[m].mean())
        total += m.sum() / len(y) * abs(conf - freq)
        table.append({"bin": b, "n": int(m.sum()), "mean_pred": round(conf, 4), "observed": round(freq, 4)})
    return float(total), table


def _reg_metrics(y: np.ndarray, p: np.ndarray) -> dict:
    return {
        "mae": float(np.abs(y - p).mean()),
        "spearman": float(spearmanr(y, p).correlation) if np.std(p) > 0 else 0.0,
        "exact_after_rounding": float((np.round(p) == y).mean()),
    }


def _cls_metrics(y: np.ndarray, p: np.ndarray) -> dict:
    out = {"brier": float(brier_score_loss(y, p)), "ece": ece(y, p)[0]}
    out["roc_auc"] = float(roc_auc_score(y, p)) if 0 < y.sum() < len(y) else float("nan")
    k = max(1, int(round(y.mean() * len(y))))  # precision at the true number of good wines
    out["precision_at_k"] = float(y[np.argsort(-p)[:k]].mean())
    return out


def _bootstrap(fn, y: np.ndarray, p: np.ndarray, seed: int) -> dict:
    rng = np.random.default_rng(seed)
    point = fn(y, p)
    draws = {k: [] for k in point}
    for _ in range(N_BOOT):
        i = rng.integers(0, len(y), len(y))
        if fn is _cls_metrics and not (0 < y[i].sum() < len(i)):
            continue
        for k, v in fn(y[i], p[i]).items():
            draws[k].append(v)
    return {k: {"value": round(point[k], 4),
                "ci95": [round(float(np.nanpercentile(draws[k], 2.5)), 4),
                         round(float(np.nanpercentile(draws[k], 97.5)), 4)]} for k in point}


@dataclass(frozen=True)
class Rung:
    name: str
    kind: str  # "reg" or "cls"

    def make(self):
        if self.name == "linear":
            return (make_pipeline(StandardScaler(), RidgeCV(alphas=np.logspace(-3, 3, 13))) if self.kind == "reg"
                    else make_pipeline(StandardScaler(), LogisticRegression(max_iter=2000)))
        if self.name == "gbm":
            return (HistGradientBoostingRegressor(random_state=SEED) if self.kind == "reg"
                    else HistGradientBoostingClassifier(random_state=SEED))
        raise ValueError(self.name)


def _predict(rung: Rung, X_tr, y_tr, X_te) -> np.ndarray:
    if rung.name == "baseline":
        return np.full(len(X_te), np.median(y_tr) if rung.kind == "reg" else y_tr.mean(), dtype=float)
    m = rung.make().fit(X_tr, y_tr)
    return m.predict(X_te) if rung.kind == "reg" else m.predict_proba(X_te)[:, 1]


def _cv(rung: Rung, X, y, groups) -> dict:
    pred = np.zeros(len(y), dtype=float)
    for tr, te in GroupKFold(5).split(X, y, groups):
        pred[te] = _predict(rung, X[tr], y[tr], X[te])
    return {k: round(v, 4) for k, v in (_reg_metrics if rung.kind == "reg" else _cls_metrics)(y, pred).items()}


def run_colour(colour: str) -> dict:
    d = load(colour)
    held = holdout_split(d["group"])
    dev, hold = d[~held], d[held]
    feature_sets = {"all_11_chemistry": [c for c in d.columns if c not in ("quality", "group")],
                    "flavor_space_4": FLAVOR_SPACE_FEATURES}
    out: dict = {"colour": colour, "n": len(d), "n_groups": int(d["group"].nunique()),
                 "n_dev": len(dev), "n_holdout": len(hold),
                 "good_rate_holdout": round(float((hold["quality"] >= GOOD).mean()), 4), "runs": []}
    for fs_name, cols in feature_sets.items():
        Xd, Xh = dev[cols].to_numpy(float), hold[cols].to_numpy(float)
        for kind in ("reg", "cls"):
            yd = dev["quality"].to_numpy(float) if kind == "reg" else (dev["quality"] >= GOOD).to_numpy(int)
            yh = hold["quality"].to_numpy(float) if kind == "reg" else (hold["quality"] >= GOOD).to_numpy(int)
            for name in ("baseline", "linear", "gbm"):
                if name == "baseline" and fs_name != "all_11_chemistry":
                    continue  # the baseline ignores features
                rung = Rung(name, kind)
                cv = _cv(rung, Xd, yd, dev["group"].to_numpy())
                p = _predict(rung, Xd, yd, Xh)
                hm = _bootstrap(_reg_metrics if kind == "reg" else _cls_metrics, yh, p, SEED)
                row = {"features": fs_name, "task": "quality" if kind == "reg" else f"good>={GOOD}",
                       "model": name, "cv5_dev": cv, "holdout": hm}
                if kind == "cls" and name != "baseline":
                    row["reliability_holdout"] = ece(yh, p)[1]
                out["runs"].append(row)
    return out


def run_transfer() -> list[dict]:
    """Train on one colour, test on the other's holdout: a real distribution shift."""
    rows = []
    data = {c: load(c) for c in ("red", "white")}
    cols = [c for c in data["red"].columns if c not in ("quality", "group")]
    for src, dst in (("red", "white"), ("white", "red")):
        tr = data[src]
        te = data[dst][holdout_split(data[dst]["group"])]
        for name in ("linear", "gbm"):
            p = _predict(Rung(name, "reg"), tr[cols].to_numpy(float), tr["quality"].to_numpy(float),
                         te[cols].to_numpy(float))
            rows.append({"train": src, "test": f"{dst} holdout", "model": name,
                         "holdout": _bootstrap(_reg_metrics, te["quality"].to_numpy(float), p, SEED)})
    return rows


def main(out_dir: Path | None = None) -> dict:
    out_dir = out_dir or LAB_ROOT / "results" / "phase1"
    out_dir.mkdir(parents=True, exist_ok=True)
    result = {"experiment": "EXP-0002", "version": EXPERIMENT_VERSION, "seed": SEED, "dataset": "uci_wine_quality",
              "origin": "real", "colours": [run_colour("red"), run_colour("white")], "transfer": run_transfer()}
    (out_dir / f"uci_quality.v{EXPERIMENT_VERSION}.json").write_text(json.dumps(result, indent=1) + "\n")
    return result
