"""Every combination of the indexes a dataset carries, and a fair split of the credit.

For a dataset with question blocks A, B, C and the person's own earlier tastings, this runs
the predictor on every subset (A, B, C, A+B, ..., A+B+C, each with and without tastings) on
the same train/test splits. The lift of the full combination over "recommend the crowd
favourite" is then split between the indexes by the Shapley rule: an index's share is its
average added lift over every order in which the indexes could have been switched on.
An index that only repeats what another already says gets little; one that adds something
new whatever else is known gets a lot. Ranges come from resampling people.

    python3.11 -m likinglab.combos [--fast]   -> results/combo_results.v1.json
"""
from __future__ import annotations

import itertools
import json
from . import stamp
import sys
from math import factorial
from pathlib import Path

import numpy as np

from . import broad as B
from . import coverage as V
from . import protocols as P

OUT = Path(__file__).resolve().parent.parent / "results" / "combo_results.v1.json"
TASTE = "own tastings"


def unions(atoms: dict) -> dict:
    out = {}
    for r in range(1, len(atoms) + 1):
        for combo in itertools.combinations(atoms, r):
            out["+".join(combo)] = np.hstack([atoms[n] for n in combo])
    return out


def _key(S, atoms, q, sparse=False):
    # On a sparse set (cuisines) the people scored change with q, so a coalition without
    # tastings must be read at the same q as one with them, or the credit mixes populations.
    blocks = "+".join(a for a in atoms if a in S)
    if TASTE in S:
        return (f"cf+{blocks}" if blocks else "cf", q)
    return (f"pop+{blocks}" if blocks else "pop", q if sparse else 0)


def shapley(acc: P.Acc, atoms: list, q: int, boot: int = 2000, seed: int = 1, sparse: bool = False) -> dict:
    players = list(atoms) + [TASTE]
    n = len(players)
    rng = np.random.default_rng(seed)
    idx = rng.integers(0, acc.n, size=(boot, acc.n))

    def value(S):                                   # element 0 is the point estimate, the rest are resamples
        a = acc.d[_key(S, atoms, q, sparse)]
        point = a[:, 0].sum() / max(a[:, 1].sum(), 1.0)
        return np.concatenate([[point], a[idx, 0].sum(1) / np.maximum(a[idx, 1].sum(1), 1.0)])

    v = {S: value(S) for r in range(n + 1) for S in map(frozenset, itertools.combinations(players, r))}
    out = {"tastings_used": q, "crowd_favourite_score": float(v[frozenset()][0]),
           "all_indexes_score": float(v[frozenset(players)][0])}
    total = v[frozenset(players)] - v[frozenset()]
    out["total_lift"] = {"value": float(total[0]), "range": [float(np.quantile(total[1:], 0.025)), float(np.quantile(total[1:], 0.975))]}
    out["credit"] = {}
    for p in players:
        phi = np.zeros(boot + 1)
        others = [x for x in players if x != p]
        for r in range(n):
            w = factorial(r) * factorial(n - r - 1) / factorial(n)
            for S in map(frozenset, itertools.combinations(others, r)):
                phi += w * (v[S | {p}] - v[S])
        alone = v[frozenset([p])] - v[frozenset()]
        last = v[frozenset(players)] - v[frozenset(others)]
        out["credit"][p] = {"lift_credit": float(phi[0]), "range": [float(np.quantile(phi[1:], 0.025)), float(np.quantile(phi[1:], 0.975))],
                            "share_of_total_lift": float(phi[0] / total[0]) if abs(total[0]) > 1e-9 else None,
                            "lift_alone": float(alone[0]), "lift_when_added_last": float(last[0]),
                            "added_last_range": [float(np.quantile(last[1:], 0.025)), float(np.quantile(last[1:], 0.975))]}
    out["every_combination"] = {" + ".join(sorted(S, key=players.index)) or "crowd favourite only": float(x[0])
                                for S, x in sorted(v.items(), key=lambda kv: (len(kv[0]), -kv[1][0]))}
    return out


def _atoms(ds) -> dict:
    return {k: z for k, z in ds.extra["blocks"].items() if "+" not in k}


def run_dense(ds, q: int, m: int | None, reps: int) -> dict:
    atoms = _atoms(ds)
    ds.extra["blocks"] = unions(atoms)
    acc = P.learning_curve(ds, reps=reps, seed=0, m=m, q_grid=(0, q))
    return {"people": ds.n_persons, "items": ds.n_items, **shapley(acc, list(atoms), q)}


def main(fast: bool = False):
    reps = 3 if fast else 20
    res = {"params": {"reps": reps}}
    jobs = [("coffee4", B.load_coffee, 2, 2, reps), ("wine", V.load_wine, 2, 2, reps * 2), ("beer", V.load_beer, 3, None, reps * 2),
            ("multicat:16 products", V.load_multicat, 11, None, reps * 2),
            ("multicat:categories", lambda: V.load_multicat(level="category"), 2, 2, reps * 2)]
    jobs += [(f"multicat:{c}", (lambda c=c: V.load_multicat(category=c)), 2, 2, reps * 2) for c in ("Chocolate", "Crisp", "Guacamole", "IceTea")]
    for name, load, q, m, r in jobs:
        res[name] = run_dense(load(), q, m, r)
        print(name, "done", flush=True)
    cu = B.load_cuisine()
    atoms = _atoms(cu)
    cu.extra["blocks"] = unions(atoms)
    acc = B.learning_curve_sparse(cu, reps=max(reps // 2, 2), seed=0, q_grid=(0, 8))
    res["cuisine"] = {"people": cu.n_persons, "items": cu.n_items, **shapley(acc, list(atoms), 8, sparse=True)}
    print("cuisine done", flush=True)
    stamp.write(OUT, res, __file__)
    print("wrote", OUT)


if __name__ == "__main__":
    main("--fast" in sys.argv)
