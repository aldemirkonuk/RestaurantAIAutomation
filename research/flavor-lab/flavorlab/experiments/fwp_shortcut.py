"""EXP-0003: can SommBench FWP measure food-wine pairing at all?

A pairing test must reward knowing that *this* wine suits *this* dish. If every
recipe carries one label whatever wine it is shown with, a model that never
reads the wine can score well, and the interaction the test claims to measure
cannot be identified. This experiment re-measures that, from the pinned file,
so the finding is a command and not a sentence.

This reproduces a measurement first made during the lab's design pass
(docs/evidence/design/P-simulation-first.md:203). Its protocol is the one used
there; nothing here was tuned after seeing a number.

- Label purity: recipes (and wines) whose rows are all "yes", all "no" or mixed.
- The wine-recipe graph: its connected components, since a split cannot cut
  rows apart without moving prevalence when one component holds most rows.
- Shortcut rows: a model that sees only the recipe text (char 2-4-gram TF-IDF +
  logistic regression, 5-fold GroupKFold by recipe, so a recipe is never in
  both train and test), one that sees only the wine name (grouped by wine), and
  a no-model rule on recipe-text length. 95% intervals resample recipes.
- The LLM reference is cited from the paper (Table 4), not measured here.
"""

from __future__ import annotations

import json
from collections import Counter

import numpy as np
import pandas as pd
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import matthews_corrcoef, roc_auc_score
from sklearn.model_selection import GroupKFold
from sklearn.pipeline import make_pipeline

from ..provenance import LAB_ROOT
from ..sources import fetch, raw_path

EXPERIMENT_VERSION = "1.0.0"
SEED = 20261002
N_BOOT = 1000
LENGTH_CUTS = (20, 25)
BEST_LLM = {"model": "gemini-2.5-flash", "mcc": 0.39, "tpr": 0.59, "tnr": 0.79,
            "source": "Brach et al. 2026, arXiv:2603.12117, Table 4 (cited, not measured)"}


def load() -> pd.DataFrame:
    fetch("sommbench_fwp")
    d = pd.read_parquet(raw_path("sommbench_fwp", "fwp-test.parquet"))
    d["y"] = (d["true_label"].str.strip().str.lower() == "yes").astype(int)
    return d


def purity(d: pd.DataFrame, key: str) -> dict:
    """How many groups are all-yes, all-no or mixed, and how many rows sit in mixed groups."""
    g = d.groupby(key)["y"].agg(["mean", "size"])
    mixed = g[(g["mean"] > 0) & (g["mean"] < 1)]
    return {"groups": int(len(g)), "all_yes": int((g["mean"] == 1).sum()), "all_no": int((g["mean"] == 0).sum()),
            "mixed": int(len(mixed)), "rows_in_mixed": int(mixed["size"].sum()),
            "multi_row_groups": int((g["size"] > 1).sum())}


def components(d: pd.DataFrame) -> dict:
    """Connected components of the bipartite wine-recipe graph (union-find)."""
    parent: dict[str, str] = {}

    def find(x: str) -> str:
        parent.setdefault(x, x)
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    for w, r in zip(d["wine"], d["recipe"]):
        a, b = find("w:" + w), find("r:" + r)
        if a != b:
            parent[a] = b
    comp = [find("w:" + w) for w in d["wine"]]
    rows = Counter(comp)
    pos = Counter(c for c, y in zip(comp, d["y"]) if y)
    big = rows.most_common(1)[0][0]
    return {"n_components": len(rows), "largest_rows": rows[big], "largest_positive": pos[big],
            "rest_rows": len(d) - rows[big], "rest_positive": int(d["y"].sum()) - pos[big]}


def group_folds(groups: pd.Series, n_splits: int = 5) -> list[tuple[np.ndarray, np.ndarray]]:
    return list(GroupKFold(n_splits=n_splits).split(np.zeros(len(groups)), groups=groups))


def oof_text_model(text: pd.Series, y: np.ndarray, groups: pd.Series) -> np.ndarray:
    p = np.zeros(len(y))
    for tr, te in group_folds(groups):
        m = make_pipeline(TfidfVectorizer(analyzer="char_wb", ngram_range=(2, 4), min_df=1),
                          LogisticRegression(max_iter=2000, random_state=SEED))
        m.fit(text.iloc[tr], y[tr])
        p[te] = m.predict_proba(text.iloc[te])[:, 1]
    return p


def _cluster_boot(y: np.ndarray, score: np.ndarray, groups: pd.Series, fn, seed: int = SEED) -> list[float]:
    rng = np.random.default_rng(seed)
    idx_by_g = {g: np.flatnonzero(groups.to_numpy() == g) for g in groups.unique()}
    keys = list(idx_by_g)
    vals = []
    for _ in range(N_BOOT):
        pick = rng.choice(len(keys), size=len(keys), replace=True)
        ix = np.concatenate([idx_by_g[keys[k]] for k in pick])
        if len(set(y[ix])) < 2:
            continue
        vals.append(fn(y[ix], score[ix]))
    return [round(float(np.percentile(vals, 2.5)), 3), round(float(np.percentile(vals, 97.5)), 3)]


def _row(name: str, y: np.ndarray, p: np.ndarray, groups: pd.Series, sees: str) -> dict:
    hard = (p >= 0.5).astype(int)
    return {"name": name, "sees": sees,
            "auc": round(float(roc_auc_score(y, p)), 3),
            "auc_ci95": _cluster_boot(y, p, groups, roc_auc_score),
            "mcc": round(float(matthews_corrcoef(y, hard)), 3),
            "mcc_ci95": _cluster_boot(y, hard, groups, matthews_corrcoef)}


def run() -> dict:
    d = load()
    y = d["y"].to_numpy()
    rows = [
        _row("recipe text only", y, oof_text_model(d["recipe"], y, d["recipe"]), d["recipe"], "recipe"),
        _row("wine name only", y, oof_text_model(d["wine"], y, d["wine"]), d["recipe"], "wine"),
    ]
    for cut in LENGTH_CUTS:
        rule = (d["recipe"].str.len() < cut).astype(float).to_numpy()
        rows.append({"name": f"recipe text < {cut} chars -> yes", "sees": "recipe length",
                     "mcc": round(float(matthews_corrcoef(y, rule.astype(int))), 3),
                     "mcc_ci95": _cluster_boot(y, rule.astype(int), d["recipe"], matthews_corrcoef)})
    return {
        "experiment": "EXP-0003", "version": EXPERIMENT_VERSION, "seed": SEED, "dataset": "sommbench_fwp",
        "n_rows": int(len(d)), "positive_rate": round(float(y.mean()), 3),
        "recipe_purity": purity(d, "recipe"), "wine_purity": purity(d, "wine"),
        "graph": components(d),
        "shortcuts": rows, "best_llm": BEST_LLM,
        "reading": "A model that never reads the wine beats every LLM in the paper. With no recipe carrying "
                   "both labels, a wine x dish effect cannot be separated from a dish effect, so FWP is not "
                   "used as a pairing yardstick (ADR 0263 ruling 10).",
    }


def main() -> None:
    out = LAB_ROOT / "results" / "phase1" / f"fwp_shortcut.v{EXPERIMENT_VERSION}.json"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(run(), indent=2))
