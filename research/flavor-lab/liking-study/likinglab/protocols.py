"""Evaluation protocols. Every number they produce is out of sample.

P1  learning_curve  a NEW guest, items other people have already rated. The guest
                    reveals q ratings (q = 0 is a stranger); we predict a fixed set of
                    items they have not tasted. One row per index and per q.
P2  cold_items      NEW items nobody has rated, known only by composition or panel
                    profile. Everyone's history on the other items may be used.
P3  permuted        the same data with each person's item-specific residuals shuffled:
                    item means and person means survive exactly, personal taste does not. Any
                    "personalisation gain" left on this data is a leak or noise.
ham_reliability     two tastings of the same ham by the same person: the ceiling.
"""
from __future__ import annotations

import numpy as np

from . import core as C

Q_GRID = (0, 1, 2, 3, 4, 6, 8, 11)


def n_targets(n_items: int) -> int:
    return 5 if n_items >= 16 else 4 if n_items >= 12 else 3


class Acc:
    """Per-person sums, so that people (not cells) are what gets resampled."""

    def __init__(self, n_persons: int):
        self.n = n_persons
        self.d: dict = {}

    def add(self, key, rows, pred, actual):
        """pred, actual: (len(rows), m). Same arithmetic as core.pair_counts / pick_value, vectorised."""
        a = self.d.setdefault(key, np.zeros((self.n, 6)))
        pred = np.broadcast_to(np.asarray(pred, float), actual.shape)
        if np.isnan(pred[~np.isnan(actual)]).any():       # a missing prediction would silently score as wrong
            raise ValueError(f"missing prediction for {key}")
        iu, ju = np.triu_indices(actual.shape[1], 1)
        da = actual[:, iu] - actual[:, ju]
        dp = pred[:, iu] - pred[:, ju]
        comp = ~np.isnan(da) & (da != 0)
        conc = ((np.sign(da) == np.sign(dp)) & comp).sum(1) + 0.5 * ((dp == 0) & comp).sum(1)
        ok = ~np.isnan(actual)
        n_ok = ok.sum(1)
        err = np.where(ok, pred - np.where(ok, actual, 0.0), 0.0)
        mean_a = np.where(ok, actual, 0.0).sum(1) / np.maximum(n_ok, 1)
        pm = np.where(ok, pred, -np.inf)
        top = np.isclose(pm, pm.max(1, keepdims=True)) & ok
        pick = np.where(top, actual, 0.0).sum(1) / np.maximum(top.sum(1), 1) - mean_a
        best = np.where(ok, actual, -np.inf).max(1) - mean_a
        valid = n_ok >= 2
        np.add.at(a, np.asarray(rows), np.column_stack(
            [conc, comp.sum(1), (err ** 2).sum(1), n_ok, np.where(valid, pick, 0.0), np.where(valid, best, 0.0)]))

    def summary(self, base: str, boot: int = 2000, seed: int = 1) -> dict:
        rng = np.random.default_rng(seed)
        idx = rng.integers(0, self.n, size=(boot, self.n))
        out = {}
        for (model, q), a in self.d.items():
            b = self.d.get((base, q))
            conc = a[:, 0].sum() / max(a[:, 1].sum(), 1.0)
            bc = a[idx, 0].sum(1) / np.maximum(a[idx, 1].sum(1), 1.0)
            row = {"concordance": conc, "ci": [float(np.quantile(bc, 0.025)), float(np.quantile(bc, 0.975))],
                   "rmse": float(np.sqrt(a[:, 2].sum() / max(a[:, 3].sum(), 1.0))),
                   "pick_capture": float(a[:, 4].sum() / max(a[:, 5].sum(), 1e-12)),
                   "pairs": float(a[:, 1].sum())}
            if b is not None and model != base:
                g = conc - b[:, 0].sum() / max(b[:, 1].sum(), 1.0)
                bg = bc - b[idx, 0].sum(1) / np.maximum(b[idx, 1].sum(1), 1.0)
                row["gain_vs_" + base] = float(g)
                row["gain_ci"] = [float(np.quantile(bg, 0.025)), float(np.quantile(bg, 0.975))]
            out[f"{model}@{q}"] = row
        return out


# ------------------------------------------------------------------------------- P1
def learning_curve(ds: C.Dataset, feature_sets=(), k: int = 2, reps: int = 20, folds: int = 5,
                   seed: int = 0, Y: np.ndarray | None = None, q_grid=Q_GRID, m: int | None = None,
                   designs: dict | None = None) -> Acc:
    Y = ds.Y if Y is None else Y
    nP, nI = Y.shape
    m = n_targets(nI) if m is None else m
    Q = [q for q in q_grid if q <= nI - m]
    rng = np.random.default_rng(seed)
    acc = Acc(nP)
    designs = {**{fs: C.design(C.feature_pcs(ds.X[fs], k)) for fs in feature_sets}, **(designs or {})}   # name -> items x (1+k)
    for _ in range(reps):
        order = rng.permutation(nP)
        for te in np.array_split(order, folds):
            tr = np.setdiff1d(order, te)
            Ytr = C.impute(Y[tr])
            b = Ytr.mean(0)
            Dtr = Ytr - b
            Yte = Y[te]
            miss = np.isnan(Yte)
            Dte = np.where(miss, 0.0, Yte - b)          # an unrated revealed item carries no information
            sig = {"level": C.cov_level(Dtr), "cf": C.cov_cf(Dtr)}
            for fs, Xt in designs.items():
                sig[f"content:{fs}"] = C.cov_content(Xt, *C.content_params(Dtr, Xt))
                a = C.blend_alpha(Dtr, Xt, rng)
                sig[f"blend:{fs}"] = (1 - a) * sig["cf"] + a * sig[f"content:{fs}"]
            mean_fns = {}
            blocks = ds.extra.get("blocks") or ({"demo": ds.Z} if ds.Z is not None else {})
            for bname, Zb in blocks.items():                # each block of pre-taste covariates is one index
                Mtr, Mte = C.ridge_mean_function(Zb[tr], Dtr, Zb[te])
                mean_fns[bname] = (Mte, C.cov_cf(Dtr - Mtr))
            if "ideal" in ds.extra:
                profile = ds.extra["cata"][tr].mean(0)   # crowd profile from the OTHER consumers
                s_tr = C.ideal_match(ds.extra["ideal"][tr], profile)
                s_te = C.ideal_match(ds.extra["ideal"][te], profile)
                Dc = Dtr - Dtr.mean(1, keepdims=True)
                gamma = float((s_tr * Dc).sum() / max((s_tr ** 2).sum(), 1e-12))
                mean_fns["stated"] = (gamma * s_te, C.cov_cf(Dtr - gamma * s_tr))
            perm = rng.permutation(nI)
            T, pool = perm[-m:], perm[:-m]
            actual = Yte[:, T]
            for q in Q:
                S = pool[:q]
                acc.add(("pop", q), te, np.tile(b[T], (len(te), 1)), actual)
                for name, Sg in sig.items():
                    acc.add((name, q), te, b[T] + C.conditional(Sg, S, T, Dte[:, S]), actual)
                for mf, (Mte, Sres) in mean_fns.items():
                    acc.add((f"pop+{mf}", q), te, b[T] + Mte[:, T], actual)
                    Rte = np.where(miss, 0.0, Yte - b - Mte)
                    acc.add((f"cf+{mf}", q), te, b[T] + Mte[:, T] + C.conditional(Sres, S, T, Rte[:, S]), actual)
    return acc


# ------------------------------------------------------------------------------- P2
def cold_items(ds: C.Dataset, fs: str, k: int = 2, reps: int = 200, seed: int = 0,
               Y: np.ndarray | None = None, F: np.ndarray | None = None) -> Acc:
    Y = ds.Y if Y is None else Y
    nP, nI = Y.shape
    mN = 3 if nI >= 12 else 2
    Yi = C.impute(Y)
    F = C.feature_pcs(ds.X[fs], k) if F is None else F      # F given: named properties instead of components
    Xt = C.design(F)
    rng = np.random.default_rng(seed)
    acc = Acc(nP)
    rows = np.arange(nP)
    hist = [q for q in (2, 4, 8) if q < nI - mN] + [nI - mN]
    for _ in range(reps):
        perm = rng.permutation(nI)
        N, A = perm[:mN], perm[mN:]
        b_A = Yi[:, A].mean(0)
        D_A = Yi[:, A] - b_A
        Om, s2 = C.content_params(D_A, Xt[A])
        Sigma = C.cov_content(Xt, Om, s2)
        D = np.zeros_like(Yi)
        D[:, A] = D_A
        flat = np.full(mN, b_A.mean())
        feat = C.item_mean_from_features(b_A, F[A], F[N])
        loo = (Yi[:, N].sum(0) - Yi[:, N]) / (nP - 1)        # what the others think of the new item
        actual = Y[:, N]
        acc.add(("unknown", 0), rows, np.tile(flat, (nP, 1)), actual)
        acc.add(("feat_mean", 0), rows, np.tile(feat, (nP, 1)), actual)
        acc.add(("others_mean", 0), rows, loo, actual)       # reference: the item is no longer new
        for q in hist:
            S = A[:q]
            pers = C.conditional(Sigma, S, N, D[:, S])
            for name, base in (("unknown", flat), ("feat_mean", feat), ("others_mean", loo)):
                acc.add((f"{name}+personal", q), rows, base + pers, actual)
                if q != 0:
                    acc.add((name, q), rows, np.broadcast_to(base, actual.shape) if base.ndim == 1 else base, actual)
    return acc


# ------------------------------------------------------------------------------- P3
def permuted(Y: np.ndarray, rng) -> np.ndarray:
    """Shuffle each person's item-specific residuals; keep popularity and scale use."""
    Yi = C.impute(Y)
    mu = Yi.mean()
    a = Yi.mean(1, keepdims=True) - mu
    b = Yi.mean(0) - mu
    E = np.stack([rng.permutation(r) for r in Yi - mu - a - b])
    E = E - E.mean(0)       # re-centre columns: item means and person means both survive exactly
    return mu + a + b + E


def null_gain(ds: C.Dataset, model: str, q: int, base: str = "pop", n_perm: int = 100, reps: int = 4,
              seed: int = 7, protocol: str = "P1", fs: str | None = None, k: int = 2, m: int | None = None) -> dict:
    """Gain of `model` over `base` on the real scores and on shuffled scores, BOTH with `reps` repeats
    (floor.py, ADR 0413). `reps` must be the repeat count of the result this floor is read against;
    for protocol P2 it is cold_items' own `reps` (no more `*10` scaling)."""
    from . import floor as F

    def score(Y, r, s):
        if protocol == "P1":
            acc = learning_curve(ds, (fs,) if fs else (), k=k, reps=r, seed=s, Y=Y, q_grid=(q,), m=m)
        else:
            acc = cold_items(ds, fs, k=k, reps=r, seed=s, Y=Y)
        a, b = acc.d[(model, q)], acc.d[(base, q)]
        return (a[:, 0].sum() / a[:, 1].sum() - b[:, 0].sum() / b[:, 1].sum(),
                F.design_hash(ds.n_persons, ds.n_items, model, base, q, protocol, fs, k, m))

    r = F.run_with_floor(score, ds.Y, permuted, n_shuffles=n_perm, reps=reps, seed=seed)
    f = r["floor"]
    return {"null_mean": f["mean"], "null_sd": f["sd"], "null_q975": f["q975"], "null_max": f["max"], "n_perm": n_perm,
            "_floor": True, "repeats_per_shuffle": f["repeats_per_shuffle"], "pair_set": f["pair_set"], "result": r["result"]}


# --------------------------------------------------------------- descriptive pieces
def variance_shares(Y: np.ndarray) -> dict:
    """Two-way split of the liking variance. The residual mixes real personal taste
    with tasting noise; the two cannot be separated without repeat tastings."""
    Yi = C.impute(Y)
    mu = Yi.mean()
    a = Yi.mean(1, keepdims=True) - mu
    b = Yi.mean(0, keepdims=True) - mu
    e = Yi - mu - a - b
    tot = ((Yi - mu) ** 2).sum()
    return {"person_level": float((a ** 2).sum() * Yi.shape[1] / tot),
            "item_popularity": float((b ** 2).sum() * Yi.shape[0] / tot),
            "person_x_item_plus_noise": float((e ** 2).sum() / tot)}


def ham_reliability(ds: C.Dataset, boot: int = 2000, seed: int = 3) -> dict:
    """Same person, same ham, tasted twice (under a different origin label each time)."""
    Y3 = ds.extra["Y3"]                                   # persons x items x 2
    nP, nI, _ = Y3.shape
    W = Y3 - Y3.mean(1, keepdims=True)                    # within-person item differences
    E = W - W.mean(0, keepdims=True)                      # ... with the item consensus removed too

    def corr(A):
        return float(np.corrcoef(A[:, :, 0].ravel(), A[:, :, 1].ravel())[0, 1])

    def conc(idx):
        c = n = 0.0
        for p in idx:
            cc, nn = C.pair_counts(Y3[p, :, 0], Y3[p, :, 1])
            c, n = c + cc, n + nn
        return c / max(n, 1.0)

    rng = np.random.default_rng(seed)
    bs = [conc(rng.integers(0, nP, nP)) for _ in range(boot)]
    rw, re = corr(W), corr(E)
    g = Y3.mean()
    ss = lambda x: float((x ** 2).sum())
    tot = ss(Y3 - g)
    person = ss(Y3.mean((1, 2), keepdims=True) - g) * nI * 2
    item = ss(Y3.mean((0, 2), keepdims=True) - g) * nP * 2
    label = ss(Y3.mean((0, 1), keepdims=True) - g) * nP * nI
    il = ss(Y3.mean(0, keepdims=True) - Y3.mean((0, 2), keepdims=True) - Y3.mean((0, 1), keepdims=True) + g) * nP
    pi = ss(Y3.mean(2, keepdims=True) - Y3.mean((1, 2), keepdims=True) - Y3.mean((0, 2), keepdims=True) + g) * 2
    pl = ss(Y3.mean(1, keepdims=True) - Y3.mean((1, 2), keepdims=True) - Y3.mean((0, 1), keepdims=True) + g) * nI
    return {"retest_r_within_person": rw, "retest_r_personal_taste_only": re,
            "retest_concordance": conc(range(nP)),
            "retest_concordance_ci": [float(np.quantile(bs, 0.025)), float(np.quantile(bs, 0.975))],
            "ceiling_concordance_from_r": C.ceiling_concordance(rw),
            "ss_shares": {"person_level": person / tot, "item": item / tot, "label": label / tot,
                          "item_x_label": il / tot, "person_x_item_stable": pi / tot, "person_x_label": pl / tot,
                          "residual": (tot - person - item - label - il - pi - pl) / tot}}
