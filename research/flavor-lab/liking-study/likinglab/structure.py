"""Two questions that turn the per-dataset numbers into an explanation.

1. taste_structure: how much of the person-by-item leftover (after removing how generous
   each person is and how popular each item is) lies along ONE shared taste direction,
   beyond what shuffled data shows. A big share means people split into camps about the
   same items; a small share means the leftover is private or noise.
2. crowd_size: on the blind coffee tasting, how the gain from stated preferences and from
   two prior tastings changes as the crowd the model learned from shrinks.

    python3.11 -m likinglab.structure [--fast]   -> results/structure_results.v1.json
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

import numpy as np

from . import broad as B
from . import core as C
from . import coverage as V
from . import protocols as P

OUT = Path(__file__).resolve().parent.parent / "results" / "structure_results.v1.json"


def _top_shares(Y: np.ndarray) -> np.ndarray:
    E = Y - Y.mean(1, keepdims=True) - Y.mean(0) + Y.mean()
    w = np.linalg.eigvalsh(E.T @ E)[::-1]
    return w / w.sum()


def taste_structure(Y: np.ndarray, n_perm: int = 200, seed: int = 0) -> dict:
    Yi = C.impute(Y)
    obs = _top_shares(Yi)
    rng = np.random.default_rng(seed)
    null = np.array([_top_shares(P.permuted(Yi, rng))[:2] for _ in range(n_perm)])
    out = {"n_persons": int(Y.shape[0]), "n_items": int(Y.shape[1])}
    for k in (0, 1):
        out[f"dim{k + 1}_share"] = float(obs[k])
        out[f"dim{k + 1}_null_mean"] = float(null[:, k].mean())
        out[f"dim{k + 1}_excess"] = float(obs[k] - null[:, k].mean())
        out[f"dim{k + 1}_p"] = float((1 + (null[:, k] >= obs[k]).sum()) / (n_perm + 1))
    return out


def crowd_size(sizes=(50, 100, 200, 400, 800, 1600, 3744), n_sub: int = 12, reps: int = 2, seed: int = 4) -> dict:
    """How many past guests the stated-preference lift needs.

    Review fix 5: each size is a sample that is then split 5-fold, so the method learns from
    80% of it; that training size is reported. Every size gets at least 8 sub-crowds (the full
    set is re-split 8 times instead), and the lift carries its spread across them.
    """
    cof = B.load_coffee()
    stated = cof.extra["blocks"]["stated"]
    rng = np.random.default_rng(seed)
    out = {}
    for n in sizes:
        rows = []
        for s in range(max(8, int(n_sub * min(1.0, 400 / n)))):
            idx = rng.choice(cof.n_persons, size=min(n, cof.n_persons), replace=False)
            sub = C.Dataset("coffee_sub", cof.Y[idx], [cof.persons[i] for i in idx], cof.items, scale=cof.scale)
            sub.extra["blocks"] = {"stated": stated[idx]}
            d = P.learning_curve(sub, reps=reps, seed=100 + s, m=2, q_grid=(0, 2)).summary("pop")
            rows.append([d["pop@0"]["concordance"], d["pop+stated@0"]["concordance"], d["cf@2"]["concordance"],
                         d["cf+stated@2"]["concordance"]])
        r = np.array(rows)
        lift = r[:, 1] - r[:, 0]
        out[str(n)] = {"subsamples": len(rows), "training_guests": int(round(0.8 * min(n, cof.n_persons))),
                       "popularity": float(r[:, 0].mean()), "stated_only": float(r[:, 1].mean()),
                       "two_tastings_only": float(r[:, 2].mean()), "stated_plus_two_tastings": float(r[:, 3].mean()),
                       "stated_lift": float(lift.mean()), "stated_lift_sd_across_subsamples": float(lift.std(ddof=1)),
                       "sd_across_subsamples_stated": float(r[:, 1].std(ddof=1))}
    return out


def main(fast: bool = False):
    n_perm = 50 if fast else 500
    sets = {n: C.load(n).Y for n in ("cocktail", "chocolate", "carrot", "apple", "bread", "ham")}
    sets["coffee4 (blind, 4 styles)"] = B.load_coffee().Y
    for name, fn in (("wine", V.load_wine), ("beer", V.load_beer), ("spirits", V.load_spirits), ("rtd", V.load_rtd),
                     ("coffee27 (one coffee, 27 brews)", V.load_coffee27)):
        sets[name] = fn().Y
    sets["multicat:16 products"] = V.load_multicat().Y
    sets["multicat:categories"] = V.load_multicat(level="category").Y
    for cat in ("Chocolate", "Crisp", "Guacamole", "IceTea"):
        sets[f"multicat:{cat}"] = V.load_multicat(category=cat).Y
    res = {"params": {"n_perm": n_perm}, "taste_structure": {k: taste_structure(v, n_perm) for k, v in sets.items()}}
    print("structure done", flush=True)
    res["crowd_size_coffee"] = crowd_size(n_sub=4 if fast else 12, reps=1 if fast else 2)
    OUT.write_text(json.dumps(res, indent=1))
    print("wrote", OUT)


if __name__ == "__main__":
    if "--crowd-only" in sys.argv:               # re-measure the crowd-size curve, keep the rest of the file
        res = json.loads(OUT.read_text())
        res["crowd_size_coffee"] = crowd_size()
        OUT.write_text(json.dumps(res, indent=1))
        print("wrote", OUT)
    else:
        main("--fast" in sys.argv)
