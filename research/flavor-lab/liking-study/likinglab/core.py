"""Data, models and metrics for the pre-taste liking study.

One model family throughout: a person's liking vector over items is

    y_p = b + m_p + d_p,        d_p ~ N(0, Sigma)

b      item means (what everyone thinks: "popularity")
m_p    a mean function of things known before tasting (demographics, a stated ideal)
Sigma  how deviations co-vary across items

Each INDEX the study compares is one choice of m_p or Sigma. Given the items a person
has already rated (S), the prediction for the items they have not tasted (T) is the
Gaussian conditional  b_T + m_T + Sigma_TS Sigma_SS^-1 (y_S - b_S - m_S).  With nothing
revealed it falls back to b_T + m_T. Nothing here is tuned on the rows it predicts.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.covariance import LedoitWolf
from sklearn.linear_model import RidgeCV

PROCESSED = Path(__file__).resolve().parent.parent / "data" / "processed"
RIDGE_ALPHAS = np.logspace(-2, 4, 25)


# ----------------------------------------------------------------------------- data
@dataclass
class Dataset:
    name: str
    Y: np.ndarray                       # persons x items, NaN = not rated
    persons: list
    items: list
    X: dict = field(default_factory=dict)   # feature-set name -> items x k array (raw units)
    Z: np.ndarray | None = None         # persons x m covariates known before tasting
    z_names: list = field(default_factory=list)
    scale: tuple = (0.0, 10.0)
    extra: dict = field(default_factory=dict)

    @property
    def n_persons(self): return self.Y.shape[0]

    @property
    def n_items(self): return self.Y.shape[1]


SCALES = {"cocktail": (0, 10), "chocolate": (0, 10), "carrot": (1, 7), "ham": (1, 9),
          "apple": (0, 99), "bread": (1, 9)}


def load(name: str, root: Path = PROCESSED) -> Dataset:
    d = root / name
    r = pd.read_csv(d / "ratings.csv")
    if "condition" in r.columns:        # ham: two tastings per person and item
        wide = r.pivot_table(index="person", columns=["item", "condition"], values="liking")
        conds = sorted(r["condition"].unique())
        items = sorted(r["item"].unique())
        persons = list(wide.index)
        Y3 = np.stack([wide.xs(c, axis=1, level="condition")[items].to_numpy(float) for c in conds], axis=2)
        ds = Dataset(name, np.nanmean(Y3, axis=2), persons, items, scale=SCALES[name])
        ds.extra["Y3"] = Y3
        ds.extra["conditions"] = conds
    else:
        wide = r.pivot(index="person", columns="item", values="liking")
        ds = Dataset(name, wide.to_numpy(float), list(wide.index), list(wide.columns), scale=SCALES[name])
    if (d / "items.csv").exists():
        it = pd.read_csv(d / "items.csv").set_index("item").loc[ds.items]
        for prefix in sorted({c.split("_")[0] for c in it.columns}):
            cols = [c for c in it.columns if c.startswith(prefix + "_")]
            ds.X[prefix] = it[cols].to_numpy(float)
            ds.extra[f"{prefix}_names"] = cols
        if len(ds.X) > 1:
            ds.X["+".join(sorted(ds.X))] = np.hstack([ds.X[k] for k in sorted(ds.X)])
    if (d / "persons.csv").exists():
        pe = pd.read_csv(d / "persons.csv").set_index("person").loc[ds.persons]
        if name == "bread":             # stated ideal: handled as its own index, not as covariates
            ds.extra["ideal"] = pe.to_numpy(float)
            post = pd.read_csv(d / "posttaste.csv")
            attrs = [c for c in post.columns if c not in ("person", "item")]
            cube = np.zeros((ds.n_persons, ds.n_items, len(attrs)))
            pi = {p: i for i, p in enumerate(ds.persons)}
            ii = {p: i for i, p in enumerate(ds.items)}
            for row in post.itertuples(index=False):
                cube[pi[row[0]], ii[row[1]], :] = row[2:]
            ds.extra["cata"] = cube     # persons x items x attributes, each person's own ticks
        else:
            ds.Z = pe.to_numpy(float)
            ds.z_names = list(pe.columns)
    return ds


# -------------------------------------------------------------------------- features
def feature_pcs(X: np.ndarray, k: int) -> np.ndarray:
    """First k principal components of standardised item features.

    Uses features only (never liking), so fitting it on every item, including the
    ones held out, is legitimate: a new item's composition is known before tasting.
    """
    Xs = X - X.mean(0)
    sd = Xs.std(0)
    Xs = Xs[:, sd > 1e-12] / sd[sd > 1e-12]
    k = min(k, Xs.shape[1], Xs.shape[0] - 1)
    U, s, _ = np.linalg.svd(Xs, full_matrices=False)
    F = U[:, :k] * s[:k]
    return F / F.std(0)


def design(F: np.ndarray) -> np.ndarray:
    return np.hstack([np.ones((F.shape[0], 1)), F])


# ---------------------------------------------------------------------------- models
def impute(Y: np.ndarray) -> np.ndarray:
    """Fill the rare missing training cell with item mean + that person's mean offset."""
    if not np.isnan(Y).any():
        return Y
    b = np.nanmean(Y, axis=0)
    off = np.nanmean(Y - b, axis=1, keepdims=True)
    return np.where(np.isnan(Y), b + off, Y)


def cov_cf(D: np.ndarray) -> np.ndarray:
    """Collaborative index: the shrunk empirical covariance of deviations across people."""
    return LedoitWolf(assume_centered=True).fit(D).covariance_


def cov_level(D: np.ndarray) -> np.ndarray:
    """Person-level index only: everyone has an offset, nothing item-specific."""
    S = D.T @ D / D.shape[0]
    n = S.shape[0]
    off = max((S.sum() - np.trace(S)) / (n * (n - 1)), 0.0)
    return off * np.ones((n, n)) + max(np.trace(S) / n - off, 1e-9) * np.eye(n)


def content_params(D_known: np.ndarray, Xt_known: np.ndarray):
    """Method-of-moments fit of  d = Xt theta + e,  theta ~ (0, Omega),  e ~ (0, s2 I).

    D_known: persons x known items. Xt_known: known items x (1 + k) design.
    Returns (Omega, s2). Omega is the covariance of personal slopes, with the noise
    that leaks into the projected covariance removed and the result clipped to PSD.
    """
    n_items, q = Xt_known.shape
    S = D_known.T @ D_known / D_known.shape[0]
    P = np.linalg.pinv(Xt_known)
    Om_raw = P @ S @ P.T
    dof = n_items - q
    if dof > 0:
        s2 = max(np.trace(S - Xt_known @ Om_raw @ Xt_known.T) / dof, 1e-9)
    else:                               # saturated: no residual left to estimate noise from
        s2 = max(0.5 * np.trace(S) / n_items, 1e-9)
    Om = Om_raw - s2 * np.linalg.pinv(Xt_known.T @ Xt_known)
    w, V = np.linalg.eigh((Om + Om.T) / 2)
    return (V * np.clip(w, 0.0, None)) @ V.T, s2


def cov_content(Xt: np.ndarray, Om: np.ndarray, s2: float) -> np.ndarray:
    """Content index: deviations co-vary only through measured item features."""
    return Xt @ Om @ Xt.T + s2 * np.eye(Xt.shape[0])


def loglik(D: np.ndarray, Sigma: np.ndarray) -> float:
    sign, logdet = np.linalg.slogdet(Sigma)
    if sign <= 0:
        return -np.inf
    sol = np.linalg.solve(Sigma, D.T)
    return float(-0.5 * (D.shape[0] * logdet + np.einsum("ij,ji->", D, sol)))


def blend_alpha(D: np.ndarray, Xt: np.ndarray, rng, alphas=(0.0, 0.25, 0.5, 0.75, 1.0), folds=4) -> float:
    """Pick the CF/content mix by held-out likelihood inside the training people."""
    idx = rng.permutation(D.shape[0])
    parts = np.array_split(idx, folds)
    score = np.zeros(len(alphas))
    for part in parts:
        tr = np.setdiff1d(idx, part)
        S = cov_cf(D[tr])
        C = cov_content(Xt, *content_params(D[tr], Xt))
        for j, a in enumerate(alphas):
            score[j] += loglik(D[part], (1 - a) * S + a * C)
    return float(alphas[int(np.argmax(score))])


def conditional(Sigma: np.ndarray, S_idx, T_idx, D_S: np.ndarray) -> np.ndarray:
    """E[d_T | d_S] for every row of D_S. Zero when nothing is revealed."""
    if len(S_idx) == 0:
        return np.zeros((D_S.shape[0], len(T_idx)))
    SS = Sigma[np.ix_(S_idx, S_idx)]
    SS = SS + 1e-9 * np.trace(SS) / len(S_idx) * np.eye(len(S_idx))
    W = np.linalg.solve(SS, Sigma[np.ix_(S_idx, T_idx)])
    return D_S @ W


def ridge_mean_function(Z_tr: np.ndarray, D_tr: np.ndarray, Z_te: np.ndarray) -> tuple:
    """Demographic index: each item's deviation regressed on standardised covariates."""
    mu, sd = np.nanmean(Z_tr, 0), np.nanstd(Z_tr, 0)
    sd[sd < 1e-12] = 1.0
    std = lambda Z: np.nan_to_num((Z - mu) / sd, nan=0.0)     # a missing covariate = the training mean
    try:
        model = RidgeCV(alphas=RIDGE_ALPHAS).fit(std(Z_tr), D_tr)
    except np.linalg.LinAlgError:   # LAPACK SVD sometimes fails to converge on a fold (seen at 20+ repeats); same ridge, eigen solver
        model = RidgeCV(alphas=RIDGE_ALPHAS, gcv_mode="eigen").fit(std(Z_tr), D_tr)
    return model.predict(std(Z_tr)), model.predict(std(Z_te))


def ideal_match(ideal: np.ndarray, profile: np.ndarray) -> np.ndarray:
    """Stated-ideal index: how well each item's crowd profile fits a person's stated ideal.

    ideal: persons x attributes (0/1). profile: items x attributes (share of OTHER
    consumers ticking it). Returns persons x items, centred within person.
    """
    prof = profile - profile.mean(0)
    s = ideal @ prof.T / np.maximum(ideal.sum(1, keepdims=True), 1.0)
    return s - s.mean(1, keepdims=True)


def item_mean_from_features(b_known: np.ndarray, F_known: np.ndarray, F_new: np.ndarray) -> np.ndarray:
    """Product-intrinsic index: predict a new item's mean liking from its features."""
    if F_known.shape[0] <= F_known.shape[1] + 1:
        return np.full(F_new.shape[0], b_known.mean())
    return RidgeCV(alphas=RIDGE_ALPHAS).fit(F_known, b_known).predict(F_new)


# --------------------------------------------------------------------------- metrics
def pair_counts(pred: np.ndarray, actual: np.ndarray) -> tuple:
    """(concordant, comparable) over item pairs for one person.

    A pair is comparable when the two actual ratings differ. A tied prediction
    scores half. 0.5 is chance; it ignores how a person uses the scale.
    """
    ok = ~np.isnan(actual)
    p, a = pred[ok], actual[ok]
    if np.isnan(p).any():                              # a missing prediction would silently score as wrong
        raise ValueError("missing prediction")
    da = a[:, None] - a[None, :]
    dp = p[:, None] - p[None, :]
    iu = np.triu_indices(len(a), 1)
    da, dp = da[iu], dp[iu]
    comp = da != 0
    conc = np.sum((np.sign(da[comp]) == np.sign(dp[comp])).astype(float)) + 0.5 * np.sum(dp[comp] == 0)
    return float(conc), float(comp.sum())


def pick_value(pred: np.ndarray, actual: np.ndarray) -> tuple:
    """(gain of the model's top pick over a random pick, gain of the best possible pick)."""
    ok = ~np.isnan(actual)
    p, a = pred[ok], actual[ok]
    if len(a) < 2:
        return 0.0, 0.0
    top = np.isclose(p, p.max())
    return float(a[top].mean() - a.mean()), float(a.max() - a.mean())


def ceiling_concordance(reliability: float) -> float:
    """Best pairwise concordance any model can reach against ONE noisy tasting.

    If a tasting correlates sqrt(reliability) with the person's stable preference and
    both are roughly normal, P(concordant) = 1/2 + arcsin(r) / pi.
    """
    r = float(np.sqrt(np.clip(reliability, 0.0, 1.0)))
    return 0.5 + np.arcsin(r) / np.pi
