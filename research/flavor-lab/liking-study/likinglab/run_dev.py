"""Run every protocol on the six development datasets -> results/dev_results.v1.json

    python3.11 -m likinglab.run_dev [--fast]

These six are DEVELOPMENT data: the protocol was designed while looking at them.
"""
from __future__ import annotations

import json
import sys
import time
from pathlib import Path

from . import core as C
from . import protocols as P

OUT = Path(__file__).resolve().parent.parent / "results" / "dev_results.v1.json"
P1_FEATURES = {"cocktail": ("compo", "senso", "compo+senso"), "chocolate": ("senso",), "carrot": ("senso",),
               "apple": ("senso",), "bread": ()}
P2_FEATURES = {"cocktail": ("compo", "senso", "compo+senso"), "chocolate": ("senso",), "carrot": ("senso",),
               "apple": ("senso",)}


def main(fast: bool = False):
    reps, cold_reps, n_perm = (4, 40, 20) if fast else (40, 400, 200)
    res = {"params": {"reps": reps, "cold_reps": cold_reps, "n_perm": n_perm, "k_feature_pcs": 2}, "datasets": {}}
    for name in ("cocktail", "chocolate", "carrot", "apple", "bread"):
        t = time.time()
        ds = C.load(name)
        m = P.n_targets(ds.n_items)
        qmax = max(q for q in P.Q_GRID if q <= ds.n_items - m)
        r = {"n_persons": ds.n_persons, "n_items": ds.n_items, "scale": ds.scale, "targets_per_split": m,
             "variance_shares": P.variance_shares(ds.Y)}
        r["P1"] = P.learning_curve(ds, P1_FEATURES[name], reps=reps, seed=0).summary("pop")
        r["P1_null_cf"] = P.null_gain(ds, "cf", qmax, n_perm=n_perm, reps=max(reps // 10, 2))
        r["P1_qmax"] = qmax
        r["P2"] = {}
        for fs in P2_FEATURES.get(name, ()):
            acc = P.cold_items(ds, fs, reps=cold_reps, seed=0)
            r["P2"][fs] = {"vs_unknown": acc.summary("unknown"), "vs_feat_mean": acc.summary("feat_mean"),
                           "vs_others_mean": acc.summary("others_mean")}
            qh = ds.n_items - (3 if ds.n_items >= 12 else 2)
            r["P2"][fs]["null_personal"] = P.null_gain(ds, "unknown+personal", qh, base="unknown", n_perm=n_perm,
                                                       reps=max(cold_reps // 100, 2), protocol="P2", fs=fs)
            r["P2"][fs]["q_all"] = qh
        res["datasets"][name] = r
        print(f"{name}: {time.time() - t:.0f}s", flush=True)
    ham = C.load("ham")
    res["datasets"]["ham"] = {"n_persons": ham.n_persons, "n_items": ham.n_items, "scale": ham.scale,
                              "reliability": P.ham_reliability(ham)}
    OUT.write_text(json.dumps(res, indent=1))
    print("wrote", OUT)


if __name__ == "__main__":
    main("--fast" in sys.argv)
