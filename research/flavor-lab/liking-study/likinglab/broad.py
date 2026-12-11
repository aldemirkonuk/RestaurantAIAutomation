"""Broad-range datasets: items that differ a lot from each other, and many people.

coffee   ~3,700 people each tasted the same four very different coffees blind, and
         answered what they usually like, how they drink coffee, and who they are.
cuisine  1,372 people rated how much they like up to 40 national cuisines (recalled
         liking, not a tasting), with demographics and self-rated knowledge/interest.
candy    85 candies: composition flags, sugar and price percentiles, and the share of
         269,000 head-to-head matchups each one won (item level, no person ids).

    python3.11 -m likinglab.broad [--fast]   -> results/broad_results.v1.json
"""
from __future__ import annotations

import json
from . import stamp
import sys
from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.linear_model import RidgeCV
from sklearn.model_selection import KFold

from . import core as C
from . import protocols as P

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "data" / "raw"
OUT = ROOT / "results" / "broad_results.v1.json"


def _dummies(df: pd.DataFrame, cols) -> np.ndarray:
    return pd.get_dummies(df[list(cols)].astype("object"), dummy_na=False).to_numpy(float)


def _flags(series: pd.Series, needles: dict) -> np.ndarray:
    s = series.fillna("")
    return np.column_stack([s.str.contains(v, regex=False).to_numpy(float) for v in needles.values()])


def load_coffee() -> C.Dataset:
    c = pd.read_csv(RAW / "tidytuesday_coffee" / "coffee_survey.csv")
    lk = [f"coffee_{x}_personal_preference" for x in "abcd"]
    c = c.dropna(subset=lk).reset_index(drop=True)
    stated = np.hstack([
        _dummies(c, ["roast_level", "style", "strength", "favorite", "caffeine"]),
        _flags(c["additions"], {"black": "just black", "milk": "Milk, dairy", "sugar": "Sugar or sweetener",
                                "syrup": "Flavor syrup"})])
    habits = np.hstack([
        c[["expertise"]].to_numpy(float),
        _dummies(c, ["cups", "total_spend", "most_paid", "most_willing", "spent_equipment", "value_cafe",
                     "value_equipment", "know_source", "taste", "wfh"]),
        _flags(c["brew"], {"pourover": "Pour over", "french": "French press", "espresso": "Espresso",
                           "machine": "Mr. Coffee", "pod": "Pod/capsule", "instant": "Instant",
                           "b2c": "Bean-to-cup", "cold": "Cold brew", "extract": "Cometeer"}),
        _flags(c["where_drink"], {"home": "At home", "office": "At the office", "go": "On the go", "cafe": "At a cafe"}),
        _flags(c["why_drink"], {"taste": "tastes good", "caffeine": "need the caffeine", "ritual": "need the ritual"})])
    demo = np.hstack([_dummies(c, ["age", "gender", "education_level", "ethnicity_race", "employment_status",
                                   "number_children", "political_affiliation"])])
    ds = C.Dataset("coffee", c[lk].to_numpy(float), list(c["submission_id"]), ["A", "B", "C", "D"], scale=(1, 5))
    ds.extra["blocks"] = {"stated": stated, "habits": habits, "demo": demo,
                          "stated+habits+demo": np.hstack([stated, habits, demo])}
    ds.extra["frame"] = c
    return ds


def load_cuisine(min_rated: int = 8) -> C.Dataset:
    f = pd.read_csv(RAW / "fivethirtyeight_foodworldcup" / "food-world-cup-data.csv", encoding="latin1")
    f.columns = [c.replace("\xca", " ").strip() for c in f.columns]
    cu = f.iloc[:, 3:43].apply(pd.to_numeric, errors="coerce")
    keep = (cu.notna().sum(axis=1) >= min_rated).to_numpy()
    f, cu = f[keep].reset_index(drop=True), cu[keep].reset_index(drop=True)
    names = [c.split("cuisine of")[-1].strip(" .:") for c in cu.columns]
    f = f.apply(lambda col: col.str.replace("\xca", "").str.strip() if col.dtype == object else col)
    ds = C.Dataset("cuisine", cu.to_numpy(float), list(f.iloc[:, 0]), names, scale=(1, 5))
    demo = _dummies(f, ["Gender", "Age", "Household Income", "Education", "Location (Census Region)"])
    involve = _dummies(f, [f.columns[1], f.columns[2]])
    ds.extra["blocks"] = {"demo": demo, "involvement": involve, "demo+involvement": np.hstack([demo, involve])}
    return ds


# ------------------------------------------------- learning curve with missing ratings
def pairwise_cov(R: np.ndarray, kappa: float = 25.0) -> np.ndarray:
    """Covariance from whoever rated both items; thin pairs are shrunk toward zero."""
    W = (~np.isnan(R)).astype(float)
    R0 = np.nan_to_num(R)
    n = W.T @ W
    S = (R0.T @ R0) / np.maximum(n, 1.0)
    shrink = n / (n + kappa)
    np.fill_diagonal(shrink, 1.0)
    S = S * shrink
    w, V = np.linalg.eigh((S + S.T) / 2)
    return (V * np.clip(w, 1e-6 * max(w.max(), 1e-12), None)) @ V.T


def ridge_blocks_sparse(Z_tr, D_tr, Z_te):
    """Per-item ridge on the people who rated that item."""
    mu, sd = np.nanmean(Z_tr, 0), np.nanstd(Z_tr, 0)
    sd[sd < 1e-12] = 1.0
    A, B = np.nan_to_num((Z_tr - mu) / sd), np.nan_to_num((Z_te - mu) / sd)
    Mtr, Mte = np.zeros((A.shape[0], D_tr.shape[1])), np.zeros((B.shape[0], D_tr.shape[1]))
    for j in range(D_tr.shape[1]):
        ok = ~np.isnan(D_tr[:, j])
        if ok.sum() < 30:
            continue
        mdl = RidgeCV(alphas=C.RIDGE_ALPHAS).fit(A[ok], D_tr[ok, j])
        Mtr[:, j], Mte[:, j] = mdl.predict(A), mdl.predict(B)
    return Mtr, Mte


def learning_curve_sparse(ds: C.Dataset, m: int = 4, q_grid=(0, 1, 2, 4, 8), reps: int = 10, folds: int = 5,
                          seed: int = 0, Y: np.ndarray | None = None) -> P.Acc:
    Y = ds.Y if Y is None else Y
    nP, nI = Y.shape
    rng = np.random.default_rng(seed)
    acc = P.Acc(nP)
    for _ in range(reps):
        order = rng.permutation(nP)
        for te in np.array_split(order, folds):
            tr = np.setdiff1d(order, te)
            b = np.nanmean(Y[tr], axis=0)
            Dtr, Dte = Y[tr] - b, Y[te] - b
            sig = {"cf": pairwise_cov(Dtr)}
            lvl = np.nanmean(Dtr, axis=1)
            v_lvl = max(np.nanvar(lvl) - np.nanmean(np.nanvar(Dtr - lvl[:, None], axis=1)) / max(np.mean((~np.isnan(Dtr)).sum(1)), 1), 1e-6)
            sig["level"] = v_lvl * np.ones((nI, nI)) + max(np.nanvar(Dtr) - v_lvl, 1e-6) * np.eye(nI)
            means = {}
            for bname, Zb in ds.extra.get("blocks", {}).items():
                Mtr, Mte = ridge_blocks_sparse(Zb[tr], Dtr, Zb[te])
                means[bname] = (Mte, pairwise_cov(Dtr - Mtr))
            for j, p in enumerate(te):
                rated = np.flatnonzero(~np.isnan(Y[p]))
                if len(rated) < m + 1:
                    continue
                perm = rng.permutation(rated)
                T, pool = perm[-m:], perm[:-m]
                actual = Y[p, T][None, :]
                for q in q_grid:
                    if q > len(pool):
                        continue
                    S = pool[:q]
                    acc.add(("pop", q), [p], b[T][None, :], actual)
                    for name, Sg in sig.items():
                        acc.add((name, q), [p], b[T] + C.conditional(Sg, S, T, Dte[j, S][None, :]), actual)
                    for bname, (Mte, Sres) in means.items():
                        acc.add((f"pop+{bname}", q), [p], (b[T] + Mte[j, T])[None, :], actual)
                        r = (Dte[j, S] - Mte[j, S])[None, :]
                        acc.add((f"cf+{bname}", q), [p], b[T] + Mte[j, T] + C.conditional(Sres, S, T, r), actual)
    return acc


# ----------------------------------------------------------------- candy (item level)
def candy(reps: int = 200, seed: int = 0) -> dict:
    d = pd.read_csv(RAW / "fivethirtyeight_candy" / "candy-data.csv")
    y = d["winpercent"].to_numpy(float)
    sets = {"composition": ["chocolate", "fruity", "caramel", "peanutyalmondy", "nougat", "crispedricewafer"],
            "form": ["hard", "bar", "pluribus"], "sugar": ["sugarpercent"], "price": ["pricepercent"]}
    sets["composition+form+sugar"] = sets["composition"] + sets["form"] + sets["sugar"]
    sets["all"] = sets["composition+form+sugar"] + sets["price"]
    rng = np.random.default_rng(seed)
    out = {}
    for name, cols in sets.items():
        X = d[cols].to_numpy(float)
        X = (X - X.mean(0)) / X.std(0)
        r2, conc = [], []
        for _ in range(reps):
            pred = np.zeros_like(y)
            for tr, te in KFold(5, shuffle=True, random_state=int(rng.integers(1 << 30))).split(X):
                pred[te] = RidgeCV(alphas=C.RIDGE_ALPHAS).fit(X[tr], y[tr]).predict(X[te])
            r2.append(1 - ((y - pred) ** 2).sum() / ((y - y.mean()) ** 2).sum())
            c, n = C.pair_counts(pred, y)
            conc.append(c / n)
        out[name] = {"r2_cv": float(np.mean(r2)), "r2_cv_sd_over_splits": float(np.std(r2)),
                     "pair_concordance_cv": float(np.mean(conc)), "n_items": int(len(y))}
    return out


def stated_roast_check(ds: C.Dataset) -> dict:
    """Plain cross-tab, no model: does saying 'I prefer light/dark roast' match the blind tasting?"""
    c, Y = ds.extra["frame"], ds.Y
    light_minus_dark = Y[:, [0, 3]].mean(1) - Y[:, 2]          # A and D (light) against C (dark)
    out = {}
    for lvl in ("Light", "Medium", "Dark"):
        v = light_minus_dark[(c["roast_level"] == lvl).to_numpy()]
        out[lvl] = {"n": int(len(v)), "share_scoring_light_coffees_above_dark": float(np.mean(v > 0)),
                    "share_tied": float(np.mean(v == 0)), "mean_difference_points": float(v.mean())}
    return out


def main(fast: bool = False):
    reps, n_perm = (3, 10) if fast else (20, 100)
    res = {"params": {"reps": reps, "n_perm": n_perm}}
    cof = load_coffee()
    r = {"n_persons": cof.n_persons, "n_items": 4, "variance_shares": P.variance_shares(cof.Y),
         "stated_roast_check": stated_roast_check(cof),
         "rank_two_unseen": P.learning_curve(cof, reps=reps, seed=0, m=2, q_grid=(0, 1, 2)).summary("pop"),
         "rank_all_four_stranger": P.learning_curve(cof, reps=reps, seed=1, m=4, q_grid=(0,)).summary("pop")}
    blocks = cof.extra.pop("blocks")
    r["null_cf_q2"] = P.null_gain(cof, "cf", 2, n_perm=n_perm, reps=reps, m=2)  # reps = the result's (floor.py, ADR 0413)
    cof.extra["blocks"] = blocks
    res["coffee"] = r
    print("coffee done", flush=True)
    cu = load_cuisine()
    res["cuisine"] = {"n_persons": cu.n_persons, "n_items": cu.n_items,
                      "mean_rated": float((~np.isnan(cu.Y)).sum(1).mean()),
                      "P1": learning_curve_sparse(cu, reps=max(reps // 2, 2), seed=0).summary("pop")}
    print("cuisine done", flush=True)
    res["candy"] = candy(reps=20 if fast else 200)
    stamp.write(OUT, res, __file__)
    print("wrote", OUT)


if __name__ == "__main__":
    main("--fast" in sys.argv)
