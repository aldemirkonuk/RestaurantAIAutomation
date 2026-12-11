"""Where could the house have an edge that the crowd favourite alone does not give?

The study found that predicting one guest's liking rarely beats the crowd favourite. This
module tests two other uses of the same scores.

1. LIST CHOICE. If a house can offer only k of the items, which k? "The k most popular"
   ignores that guests differ. "The k that leave the fewest guests without something they
   like" uses the differences between guests and needs no information about any one guest.
   For each tasted set: choose both lists from 80% of the people, score them on the other
   20% by (a) how much each guest likes the best item on the list and (b) whether the list
   holds the guest's own favourite. Repeat over splits; ranges from resampling people.

2. WHO GAINS. On the four coffees, the lift from the stated-preference question is an
   average. Split by what the guest answered: the guests whose taste runs against the crowd
   are the ones the crowd favourite fails, so the gain should sit with them.

    python3.11 -m likinglab.edge [--fast]   -> results/edge.v1.json
"""
import itertools
import json
from . import stamp
import sys
from pathlib import Path

import numpy as np
from sklearn.model_selection import KFold

from . import broad as B, core as C, coverage as V, floor as F, protocols as P

OUT = Path(__file__).resolve().parent.parent / "results" / "edge.v1.json"


def _value(Y, items):
    """Per person: liking of the best item on the list (NaN if they scored none of it)."""
    sub = Y[:, list(items)]
    out = np.full(len(Y), np.nan)
    ok = ~np.isnan(sub).all(1)
    out[ok] = np.nanmax(sub[ok], axis=1)
    return out


def _choose(Y, k):
    n = Y.shape[1]
    top = tuple(np.argsort(-np.nanmean(Y, 0))[:k])
    score = lambda s: np.nanmean(_value(Y, s))
    if sum(1 for _ in itertools.islice(itertools.combinations(range(n), k), 5001)) <= 5000:
        cover = max(itertools.combinations(range(n), k), key=score)
    else:                                            # too many lists to try them all: add one item at a time
        cover = ()
        for _ in range(k):
            cover += (max((j for j in range(n) if j not in cover), key=lambda j: score(cover + (j,))),)
    return top, tuple(sorted(cover))


def list_choice(Y, k, reps, seed=0, boot=2000):
    nP = len(Y)
    fav_all = _value(Y, range(Y.shape[1]))
    d_like, d_fav, base_like, base_fav, differ = np.zeros(nP), np.zeros(nP), np.zeros(nP), np.zeros(nP), []
    rng = np.random.default_rng(seed)
    for _ in range(reps):
        for tr, te in KFold(5, shuffle=True, random_state=int(rng.integers(1 << 30))).split(Y):
            top, cover = _choose(Y[tr], k)
            differ.append(set(top) != set(cover))
            vt, vc = _value(Y[te], top), _value(Y[te], cover)
            ok = ~np.isnan(vt) & ~np.isnan(vc)
            d_like[te[ok]] += (vc - vt)[ok]
            ft, fc = (vt >= fav_all[te]).astype(float), (vc >= fav_all[te]).astype(float)
            d_fav[te[ok]] += (fc - ft)[ok]
            base_like[te[ok]] += vt[ok]
            base_fav[te[ok]] += ft[ok]
    d_like, d_fav, base_like, base_fav = d_like / reps, d_fav / reps, base_like / reps, base_fav / reps
    idx = np.random.default_rng(seed + 1).integers(0, nP, (boot, nP))
    rng_of = lambda x: [float(np.quantile(x[idx].mean(1), 0.025)), float(np.quantile(x[idx].mean(1), 0.975))]
    sd = float(np.nanstd(Y))
    return {"k": k, "lists_differ_share_of_splits": float(np.mean(differ)),
            "popular_list": {"liking_of_best_item": float(base_like.mean()), "share_with_their_favourite": float(base_fav.mean())},
            "gain_in_liking_points": float(d_like.mean()), "gain_in_liking_points_range": rng_of(d_like),
            "gain_in_liking_sd_units": float(d_like.mean() / sd),
            "gain_in_share_with_favourite": float(d_fav.mean()), "gain_in_share_with_favourite_range": rng_of(d_fav)}


def who_gains(reps, boot=2000, n_perm=20):
    cof = B.load_coffee()
    c = cof.extra["frame"]
    cof.extra["blocks"] = {"stated": cof.extra["blocks"]["stated"]}
    acc = P.learning_curve(cof, reps=reps, seed=0, m=4, q_grid=(0,))
    a, b = acc.d[("pop+stated", 0)], acc.d[("pop", 0)]
    brng = np.random.default_rng(5)
    out = {}
    # the same split by answer on shuffled scores: every group should sit at a coin flip
    roast = c["roast_level"].fillna("no answer").to_numpy()

    def score(Y, r, s):   # crowd-favourite score per stated-roast group, `r` repeats (floor.py, ADR 0413)
        nb = P.learning_curve(cof, reps=r, seed=s, m=4, q_grid=(0,), Y=Y).d[("pop", 0)]
        return ({v: nb[roast == v, 0].sum() / nb[roast == v, 1].sum() for v in ("Dark", "Medium", "Light")},
                F.design_hash(cof.n_persons, 4, "pop", 0, "roast"))

    fl = F.run_with_floor_multi(score, cof.Y, P.permuted, n_shuffles=n_perm, reps=reps, seed=9)
    out["shuffled_scores_crowd_favourite_by_roast_answer"] = {
        v: {"mean": f["mean"], "lowest": f["min"], "highest": f["max"], "_floor": True,
            "repeats_per_shuffle": f["repeats_per_shuffle"], "pair_set": f["pair_set"]} for v, f in fl["floors"].items()}
    out["shuffled_scores_result"] = fl["result"]
    for col in ("roast_level", "style"):
        ans = c[col].fillna("no answer").to_numpy()
        rows = {}
        for v in np.unique(ans):
            g = ans == v
            if g.sum() < 100:
                continue
            crowd, asked = b[g, 0].sum() / b[g, 1].sum(), a[g, 0].sum() / a[g, 1].sum()
            ii = np.flatnonzero(g)[brng.integers(0, g.sum(), (boot, g.sum()))]
            bc = b[ii, 0].sum(1) / b[ii, 1].sum(1)
            rows[str(v)] = {"people": int(g.sum()), "share_of_people": float(g.mean()), "crowd_favourite_score": float(crowd),
                            "crowd_favourite_range": [float(np.quantile(bc, 0.025)), float(np.quantile(bc, 0.975))],
                            "with_question_score": float(asked), "lift": float(asked - crowd),
                            "top_pick_crowd": float(b[g, 4].sum() / b[g, 5].sum()), "top_pick_with_question": float(a[g, 4].sum() / a[g, 5].sum())}
        out[col] = dict(sorted(rows.items(), key=lambda kv: kv[1]["crowd_favourite_score"]))
    return out


def main(fast: bool = False) -> dict:
    reps = 2 if fast else 10
    sets = {n: C.load(n).Y for n in ("cocktail", "chocolate", "carrot", "apple", "bread", "ham")}
    sets["coffee4"] = B.load_coffee().Y
    for name, fn in (("wine", V.load_wine), ("beer", V.load_beer), ("spirits", V.load_spirits), ("rtd", V.load_rtd),
                     ("coffee27", V.load_coffee27), ("multicat:16 products", V.load_multicat)):
        sets[name] = fn().Y
    for cat in ("Chocolate", "Crisp", "Guacamole", "IceTea"):
        sets[f"multicat:{cat}"] = V.load_multicat(category=cat).Y
    out = {"what": "List choice: the k most popular items against the k that leave the fewest guests without something "
                   "they like, both chosen from 80% of people and scored on the rest.", "reps": reps, "list_choice": {}}
    for name, Y in sets.items():
        ks = [k for k in (1, 2, 3) if k < Y.shape[1]][1:] if Y.shape[1] <= 4 else [2, 3]
        out["list_choice"][name] = {"people": int(len(Y)), "items": int(Y.shape[1]),
                                    "by_k": [list_choice(Y, k, reps) for k in ks]}
        print(name, [(r["k"], round(r["gain_in_liking_sd_units"], 3), round(r["gain_in_share_with_favourite"], 3),
                      [round(x, 3) for x in r["gain_in_share_with_favourite_range"]], round(r["lists_differ_share_of_splits"], 2))
                     for r in out["list_choice"][name]["by_k"]], flush=True)
    out["who_gains_coffee4"] = who_gains(reps)
    w = out["who_gains_coffee4"]["roast_level"]
    below = sum(v["people"] for v in w.values() if v["crowd_favourite_range"][1] < 0.5)
    out["who_gains_summary"] = {"people_with_an_answer_counted": int(sum(v["people"] for v in w.values())),
                                "people_served_worse_than_a_coin_flip_by_the_crowd_favourite": int(below),
                                "share": float(below / sum(v["people"] for v in w.values()))}
    stamp.write(OUT, out, __file__)
    return out


if __name__ == "__main__":
    r = main("--fast" in sys.argv)
    print(r["who_gains_summary"], r["who_gains_coffee4"]["shuffled_scores_crowd_favourite_by_roast_answer"])
    for col in ("roast_level", "style"):
        for k, v in r["who_gains_coffee4"][col].items():
            print(col, k, v["people"], round(v["crowd_favourite_score"], 3), round(v["with_question_score"], 3), round(v["top_pick_crowd"], 2), round(v["top_pick_with_question"], 2))
