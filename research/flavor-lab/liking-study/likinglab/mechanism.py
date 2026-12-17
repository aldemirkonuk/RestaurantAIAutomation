"""Does a guest have a stable, named response to a measured property of the item?

The earlier modules used item properties as anonymous components. This one keeps the names,
so a prediction can be read as a sum of reasons: "this drink is high in X; this guest's
liking moves by this much per unit of X". Four tests, on the datasets that carry measured
properties for every item (apple, chocolate, cocktail, coffee27):

  trait     For each named property: is a guest's slope on it the same when measured on two
            disjoint halves of the items? (split-half, Spearman-Brown; shuffled scores as the floor)
  known     Items the crowd has rated: crowd favourite, vs + this guest's named slopes learned
            from q of their own tastings, vs the anonymous-component and rating-only models.
  new       An item nobody has rated: its properties alone, vs + this guest's named slopes.
  explain   One worked prediction split into named contributions that sum to the prediction.

The named properties per dataset are fixed below. Changes made after the adversarial review
(evidence/A3-adversary-mechanism.md): properties that move together across the items (|r| > 0.7)
are merged into one named axis; a set with fewer than 5 items per half is reported as not
testable; scores are centred within guest and serving week where a week exists (coffee27: every
guest got each brew in the same week, and a guest's good or bad week read as a slope on strength);
the floor for "more than a meaningless direction" is 400 random properties at the same number of
splits, with the bar divided by the number of named axes tested.

    python3.11 -m likinglab.mechanism [--fast]   -> results/mechanism.v1.json
"""
import json
import sys
from pathlib import Path

import numpy as np

from . import core as C, coverage as V, protocols as P

OUT = Path(__file__).resolve().parent.parent / "results" / "mechanism.v1.json"

# dataset -> (feature set, {name: column}) ; chosen for meaning, at most ~1 property per 3 items
AXES = {
    "apple": ("senso", {"sweet": "senso_flsweet", "acid": "senso_flacids", "crisp": "senso_txcrisp", "juicy": "senso_txjuicy"}),
    "chocolate": ("senso", {"cocoa": "senso_CocoaF", "crunchy": "senso_Crunchy"}),
    "cocktail": ("senso", {"sweet": "senso_sweet", "bitter": "senso_bitterness", "strong": "senso_strongness",
                           "thick": "senso_thickness", "pulp": "senso_pulp"}),
    "cocktail (recipe)": ("compo", {"banana": "compo_banana", "mango": "compo_mango", "lemon": "compo_lemon"}),
    # titratable acidity moves with dissolved solids (r = 0.98 across the 27 brews), so the two cannot be told apart here
    "coffee27": ("compo", {"strength (dissolved solids)": 0, "extraction": 1, "brew temperature": 4}),
}


def _load(name):
    if name == "coffee27":
        return V.load_coffee27()
    return C.load(name.split(" ")[0])


def _phi(x):
    from math import erf, sqrt
    return 0.5 * (1 + erf(x / sqrt(2)))


def _z(x):
    return (x - x.mean(0)) / x.std(0)


def named(ds, name, merge_above=0.7):
    """Named axes. A property that moves with an earlier one across the items is folded into it."""
    fs, ax = AXES[name]
    cols = ds.extra.get(f"{fs}_names")
    idx = [cols.index(c) if isinstance(c, str) else c for c in ax.values()]
    X, labels = _z(ds.X[fs][:, idx]), list(ax)
    R = np.corrcoef(X.T)
    keep, names = [], []
    for j, lab in enumerate(labels):
        hit = next((k for k in keep if abs(R[j, k]) > merge_above), None)
        if hit is None:
            keep.append(j)
            names.append(lab)
        else:
            i = keep.index(hit)
            names[i] += f" (moves with {lab}, r = {R[j, hit]:+.2f})"
    return names, X[:, keep]


def week_of_item(ds):
    """coffee27 only: the week each brew was served in (the same week for every guest)."""
    if ds.name != "coffee27":
        return None
    w = ds.extra["frame"].groupby("Brew")["Week"].first().loc[ds.items].to_numpy()
    return w


def _within(A, groups, axis):
    """Centre A within each group of items (axis = the item axis)."""
    if groups is None:
        return A
    A = A.astype(float).copy()
    for g in np.unique(groups):
        sel = groups == g
        if axis == 1:
            A[:, sel] -= A[:, sel].mean(1, keepdims=True)
        else:
            A[sel] -= A[sel].mean(0)
    return A


def _split_r(Y, X, rng, n_split):
    """Half-to-half repeatability, across guests, of (a) how strongly a guest follows the crowd's
    ordering and (b) the guest's slope on each property once that is taken out.

    A guest who only uses a narrow or wide part of the scale has the crowd's ordering scaled up or
    down. Measured naively that looks like a personal slope on every property the crowd cares about
    (a toy set with one shared taste and varied scale use gave r = 0.64). So within each half the
    guest's scores are first regressed on what the other guests give those items, and the slope on a
    property is taken from what is left, along the part of the property the crowd's ordering does
    not already carry. What a guest does along the crowd's ordering is reported separately (follow).
    """
    nP, nI = Y.shape
    B = (Y.sum(0) - Y) / (nP - 1)                      # for each guest: the other guests' mean per item
    r = np.full((n_split, X.shape[1] + 1), np.nan)
    for s in range(n_split):
        perm = rng.permutation(nI)
        est = []
        for h in (perm[: nI // 2], perm[nI // 2:]):
            yc = Y[:, h] - Y[:, h].mean(1, keepdims=True)
            bc = B[:, h] - B[:, h].mean(1, keepdims=True)
            follow = (yc * bc).sum(1) / np.maximum((bc ** 2).sum(1), 1e-12)
            res = yc - follow[:, None] * bc
            xc = X[h] - X[h].mean(0)
            cb = Y[:, h].mean(0) - Y[:, h].mean()
            xp = xc - np.outer(cb, cb @ xc) / max(cb @ cb, 1e-12)
            norm = (xp ** 2).sum(0)
            sl = res @ xp / np.maximum(norm, 1e-12)
            sl[:, norm < 0.1 * (xc ** 2).sum(0)] = np.nan       # the property is the crowd's ordering in this half
            est.append(np.column_stack([follow, sl]))
        a_, b_ = est[0] - est[0].mean(0), est[1] - est[1].mean(0)
        r[s] = (a_ * b_).sum(0) / np.sqrt(np.maximum((a_ ** 2).sum(0) * (b_ ** 2).sum(0), 1e-24))
    return np.nanmean(r, 0), np.isnan(r).mean(0)


def _sb(r):
    return float(max(2 * r / (1 + r), 0.0)) if r > -1 else 0.0


def trait(ds, names, X, n_split, n_perm, seed=0, n_random=400):
    """Is the personal slope on each named axis a repeatable trait of the guest?"""
    rng = np.random.default_rng(seed)
    nP, nI = ds.Y.shape
    if nI // 2 < 5:
        return {"not_testable": f"{nI} items: a half holds {nI // 2}, and after the mean and the crowd's ordering are "
                                "taken out one direction is left, so no property can be told from another"}
    groups = week_of_item(ds)
    Y = _within(C.impute(ds.Y), groups, 1)
    X = _within(X, groups, 0)
    r, skipped = _split_r(Y, X, rng, n_split)
    null = np.array([_split_r(_within(P.permuted(C.impute(ds.Y), rng), groups, 1), X, rng, max(n_split // 5, 10))[0] for _ in range(n_perm)])
    rand = _split_r(Y, _within(_z(rng.normal(size=(nI, n_random))), groups, 0), rng, n_split)[0][1:]
    B = (Y.sum(0) - Y) / (nP - 1)
    yc, bc = Y - Y.mean(1, keepdims=True), B - B.mean(1, keepdims=True)
    follow = (yc * bc).sum(1) / (bc ** 2).sum(1)
    res = yc - follow[:, None] * bc
    xc, cb = X - X.mean(0), Y.mean(0) - Y.mean()
    xp = xc - np.outer(cb, cb @ xc) / (cb @ cb)
    slopes = res @ xp / np.maximum((xp ** 2).sum(0), 1e-12)
    rel_f = _sb(r[0])
    sd_f = float(follow.std() * np.sqrt(rel_f))
    out = {"centred_within_serving_week": groups is not None,
           "follows_the_crowd": {
               "half_to_half_r": float(r[0]), "reliability_all_items": rel_f, "shuffled_max": float(null[:, 0].max()),
               "mean": float(follow.mean()), "spread_noise_removed": sd_f,
               "share_of_guests_below_zero": float(_phi(-follow.mean() / sd_f)) if sd_f > 0 else 0.0,
               "share_of_guests_below_half": float(_phi((0.5 - follow.mean()) / sd_f)) if sd_f > 0 else 0.0},
           "random_direction": {"n": n_random, "median_r": float(np.nanmedian(rand)), "q95_r": float(np.nanquantile(rand, 0.95))},
           "properties": {}}
    for j, n in enumerate(names):
        rj = r[j + 1]
        if np.isnan(rj) or skipped[j + 1] > 0.5:
            out["properties"][n] = {"not_separable_from_the_crowd_ordering": True}
            continue
        rel = _sb(rj)
        out["properties"][n] = {
            "half_to_half_r": float(rj), "reliability_all_items": rel,
            "shuffled_max": float(np.nanmax(null[:, j + 1])),
            "beats_shuffled_scores": bool(rj > np.nanmax(null[:, j + 1])),
            "share_of_random_directions_at_or_above": float((np.sum(rand >= rj) + 1) / (np.sum(~np.isnan(rand)) + 1)),
            "guest_slope_sd_points_per_sd": float(np.nanstd(slopes[:, j]) * np.sqrt(rel)),
            "share_of_property_left_after_the_crowd_ordering": float((xp[:, j] ** 2).sum() / (xc[:, j] ** 2).sum())}
    return out


def known(ds, fs, X, reps, n_perm, extra=None):
    designs = {"named": C.design(X), **(extra or {})}
    acc = P.learning_curve(ds, feature_sets=(fs,), reps=reps, seed=0, designs=designs)
    s = acc.summary("pop")
    qmax = max(q for (_, q) in acc.d)
    keep = {k: v for k, v in s.items() if k.split("@")[0] in ("pop", "cf", "content:named", f"content:{fs}", "blend:named",
                                                             *[f"content:{e}" for e in (extra or {})])}
    def lift(a, q):
        g, b = a.d[("content:named", q)], a.d[("pop", q)]
        return float(g[:, 0].sum() / g[:, 1].sum() - b[:, 0].sum() / b[:, 1].sum())

    Xd = C.design(X)
    rng, null = np.random.default_rng(11), []
    for i in range(n_perm):                 # as many repeats per shuffle as the result it is compared with
        a = P.learning_curve(ds, reps=reps, seed=3000 + i, Y=P.permuted(ds.Y, rng), designs={"named": Xd}, q_grid=(qmax,))
        null.append(lift(a, qmax))
    observed = lift(acc, qmax)
    # Which items were in the study is also a draw. Leave each item out in turn (jackknife) for that spread.
    nI = ds.n_items
    m = P.n_targets(nI)
    qj = max(q for q in P.Q_GRID if q <= nI - 1 - m)
    loo = []
    for i in range(nI):
        kp = np.setdiff1d(np.arange(nI), [i])
        a = P.learning_curve(ds, reps=reps, seed=0, Y=ds.Y[:, kp], designs={"named": Xd[kp]}, q_grid=(qj,), m=m)
        loo.append(lift(a, qj))
    loo = np.array(loo)
    se_items = float(np.sqrt((nI - 1) / nI * ((loo - loo.mean()) ** 2).sum()))
    at_qj = lift(acc, qj)
    g, b = acc.d[("content:named", qj)], acc.d[("pop", qj)]
    idx = np.random.default_rng(1).integers(0, acc.n, size=(2000, acc.n))
    se_guests = float(np.std(g[idx, 0].sum(1) / g[idx, 1].sum(1) - b[idx, 0].sum(1) / b[idx, 1].sum(1)))
    se = float(np.hypot(se_items, se_guests))
    return {"by_model_at_own_tastings": keep, "most_own_tastings": int(qmax),
            "shuffled_lift_named_at_most": {"mean": float(np.mean(null)), "q975": float(np.quantile(null, 0.975)), "max": float(np.max(null)),
                                            "repeats_per_shuffle": int(reps), "shuffles": int(n_perm),
                                            "observed_lift": observed, "share_of_shuffles_at_or_above": float(np.mean(np.array(null) >= observed))},
            "lift_named_guests_and_items": {"own_tastings": int(qj), "lift": at_qj, "se_guests": se_guests, "se_items_jackknife": se_items,
                                            "range": [at_qj - 1.96 * se, at_qj + 1.96 * se],
                                            "lowest_and_highest_with_one_item_left_out": [float(loo.min()), float(loo.max())]}}


def new_item(ds, fs, X, reps):
    out = {}
    for label, F in (("named", X), ("components", None)):          # as many components as named axes
        s = P.cold_items(ds, fs, k=X.shape[1], reps=reps, seed=0, F=F).summary("unknown")
        out[label] = {k: v for k, v in s.items() if k.split("@")[0] in ("unknown", "feat_mean", "feat_mean+personal", "unknown+personal", "others_mean")}
    return out


def explain(ds, names, X, person, target, seed=0):
    """One prediction as named contributions. Slopes: the guest's, learned from every item but the target.

    An illustration of the form only. The review showed the parts are not yet reasons: with this few
    items a guest's slope can change sign when one item is left out, and a slope on a property the
    crowd likes carries the guest's scale use (this function does not take "follows the crowd" out).
    """
    Y = C.impute(ds.Y)
    others = np.setdiff1d(np.arange(ds.n_persons), [person])
    known_items = np.setdiff1d(np.arange(ds.n_items), [target])
    b = Y[others].mean(0)
    Xt = C.design(X)
    Om, s2 = C.content_params(Y[others][:, known_items] - b[known_items], Xt[known_items])
    A = Xt[known_items]
    d = Y[person, known_items] - b[known_items]
    theta = Om @ A.T @ np.linalg.solve(A @ Om @ A.T + s2 * np.eye(len(known_items)), d)
    parts = {"what the crowd gives this item": float(b[target]), "this guest's general level": float(theta[0])}
    for j, n in enumerate(names):
        parts[f"{n}: item is {X[target, j]:+.2f} SD, guest's slope is {theta[j + 1]:+.2f} points per SD"] = float(theta[j + 1] * X[target, j])
    return {"guest": str(ds.persons[person]), "item": str(ds.items[target]), "contributions": parts,
            "predicted": float(sum(parts.values())), "actual": float(ds.Y[person, target])}


def main(fast=False):
    reps, n_split, n_perm, creps = (2, 40, 5, 20) if fast else (20, 300, 40, 200)
    out = {"what": "Named, measured item properties as reasons for liking. See the module docstring.",
           "named_properties": {k: list(v[1]) for k, v in AXES.items()}, "datasets": {}}
    for name in AXES:
        ds = _load(name)
        fs = AXES[name][0]
        names, X = named(ds, name)
        r = {"guests": ds.n_persons, "items": ds.n_items, "named_axes_after_merging": names,
             "trait_named": trait(ds, names, X, n_split, n_perm)}
        extra = None
        if name == "coffee27":                      # an ideal point: liking may peak inside the range, not rise without end
            Xc = np.hstack([X, _z(X[:, :2] ** 2)])              # strength and extraction, squared
            extra = {"named+curved": C.design(Xc)}
        r["known_items"] = known(ds, fs, X, reps, n_perm, extra)
        r["new_item"] = new_item(ds, fs, X, creps)
        prng = np.random.default_rng(4)
        r["worked_examples"] = [explain(ds, names, X, int(prng.integers(ds.n_persons)), int(prng.integers(ds.n_items))) for _ in range(2)]
        r["worked_examples_are"] = "illustrations of the form; the parts are not stable enough to be called a guest's reasons"
        C_ = np.corrcoef(X.T)
        r["largest_correlation_between_named_axes"] = float(np.abs(C_ - np.eye(len(names))).max()) if len(names) > 1 else 0.0
        out["datasets"][name] = r
        tp = r["trait_named"].get("properties", {})
        print(name, r["trait_named"].get("not_testable", {k[:14]: (round(v.get("half_to_half_r", float("nan")), 2),
              round(v.get("share_of_random_directions_at_or_above", float("nan")), 3)) for k, v in tp.items()}), flush=True)
        OUT.write_text(json.dumps(out, indent=1) + "\n")
    tested = [(d, k) for d, r in out["datasets"].items() for k, v in r["trait_named"].get("properties", {}).items() if "half_to_half_r" in v]
    bar = 0.05 / max(len(tested), 1)
    for d, k in tested:
        v = out["datasets"][d]["trait_named"]["properties"][k]
        v["is_a_trait"] = bool(v["beats_shuffled_scores"] and v["share_of_random_directions_at_or_above"] < bar)
    out["trait_summary"] = {"named_axes_tested": len(tested), "bar_per_test": bar,
                            "traits": [f"{d}: {k}" for d, k in tested if out["datasets"][d]["trait_named"]["properties"][k]["is_a_trait"]]}
    OUT.write_text(json.dumps(out, indent=1) + "\n")
    print(out["trait_summary"])
    return out


if __name__ == "__main__":
    main("--fast" in sys.argv)
