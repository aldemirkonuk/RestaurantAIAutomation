"""The baseline ladder for M1's trait fields (LAB-PROGRAM.md sections 3.2 and 10.4).

L0  overall majority.
L0t majority within wine type.
L1  grape x type lookup, shrunk to the type distribution by a pseudo-count alpha
    (empirical Bayes in the Dirichlet sense); a wine whose grape is hidden or
    unseen falls back to its type.

Balanced accuracy rewards minority-class recall, which a plain argmax under
class imbalance rarely earns. So L0t and L1 are also offered with the
"balanced" decision rule (argmax of posterior / class prior), the rule that
maximises balanced accuracy for a calibrated posterior. Offering it makes the
baseline stronger, which can only make P8's claim harder to earn.

Everything here is fitted and selected on dev, by producer-grouped
cross-validation inside dev. Test is never read.
"""

from __future__ import annotations

from collections import Counter, defaultdict

import numpy as np
import pandas as pd
from sklearn.metrics import balanced_accuracy_score
from sklearn.model_selection import GroupKFold

ALPHAS = (1, 3, 10, 30)
N_BOOT = 1000


def _dist(labels, classes, smooth: float = 0.0) -> np.ndarray:
    c = Counter(labels)
    v = np.array([c[k] + smooth for k in classes], dtype=float)
    return v / v.sum() if v.sum() else np.full(len(classes), 1 / len(classes))


class Ladder:
    """Fit once on (type, grape, y); predict with any rung and decision rule."""

    def __init__(self, types: pd.Series, grapes: pd.Series, y: pd.Series):
        self.classes = sorted(y.unique())
        self.prior = _dist(y, self.classes)
        self.by_type = {t: _dist(y[types == t], self.classes, smooth=1.0) for t in types.unique()}
        self.counts: dict[tuple, Counter] = defaultdict(Counter)
        for t, g, c in zip(types, grapes, y):
            if g:
                self.counts[(t, g)][c] += 1

    def posterior(self, rung: str, t: str, g: str | None, alpha: float = 10) -> np.ndarray:
        if rung == "L0":
            return self.prior
        base = self.by_type.get(t, self.prior)
        if rung == "L0t" or not g or (t, g) not in self.counts:
            return base
        c = self.counts[(t, g)]
        n = sum(c.values())
        return (np.array([c[k] for k in self.classes]) + alpha * base) / (n + alpha)

    def predict(self, rung: str, types, grapes, rule: str = "argmax", alpha: float = 10) -> list:
        out = []
        for t, g in zip(types, grapes):
            p = self.posterior(rung, t, g, alpha)
            if rule == "balanced":
                p = p / np.maximum(self.prior, 1e-12)
            out.append(self.classes[int(np.argmax(p))])
        return out


def _cluster_ci(y, p, groups, seed: int) -> list[float]:
    rng = np.random.default_rng(seed)
    y, p, groups = np.asarray(y), np.asarray(p), np.asarray(groups)
    idx = {g: np.flatnonzero(groups == g) for g in np.unique(groups)}
    keys = list(idx)
    vals = []
    for _ in range(N_BOOT):
        ix = np.concatenate([idx[keys[k]] for k in rng.choice(len(keys), len(keys))])
        if len(set(y[ix])) > 1:
            vals.append(balanced_accuracy_score(y[ix], p[ix]))
    return [round(float(np.percentile(vals, 2.5)), 3), round(float(np.percentile(vals, 97.5)), 3)]


def dev_ladder(frame: pd.DataFrame, field: str, visible_grape: pd.Series, seed: int, n_splits: int = 5) -> dict:
    """Out-of-fold balanced accuracy for every rung on dev rows that carry `field`.

    `frame` has columns type, grape (the stated first grape, used to fit) and
    group; `visible_grape` is the grape a contender may see under the condition
    (None where masked), used to predict.
    """
    d = frame[frame[field].notna()].copy()
    d["seen"] = visible_grape.loc[d.index]
    y = d[field].to_numpy()
    variants = [("L0", "argmax", None)] + [(r, rule, None) for r in ("L0t",) for rule in ("argmax", "balanced")] + \
               [("L1", rule, a) for rule in ("argmax", "balanced") for a in ALPHAS]
    oof = {v: np.empty(len(d), dtype=object) for v in variants}
    for tr, te in GroupKFold(n_splits=n_splits).split(d, groups=d["group"]):
        lad = Ladder(d["type"].iloc[tr], d["grape"].iloc[tr], d[field].iloc[tr])
        for rung, rule, a in variants:
            oof[(rung, rule, a)][te] = lad.predict(rung, d["type"].iloc[te], d["seen"].iloc[te], rule, a or 10)
    rows = []
    for (rung, rule, a), p in oof.items():
        rows.append({"rung": rung, "rule": rule, "alpha": a,
                     "balanced_accuracy": round(float(balanced_accuracy_score(y, p)), 3),
                     "ci95": _cluster_ci(y, p, d["group"], seed)})
    best = max(rows, key=lambda r: r["balanced_accuracy"])
    return {"field": field, "n_dev": int(len(d)), "classes": dict(Counter(y)), "variants": rows, "best": best}
