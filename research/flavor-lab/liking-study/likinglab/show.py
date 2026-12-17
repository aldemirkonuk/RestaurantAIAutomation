"""Print the development results as compact tables:  python3.11 -m likinglab.show [results.json]"""
import json
import sys
from pathlib import Path

path = sys.argv[1] if len(sys.argv) > 1 else Path(__file__).resolve().parent.parent / "results" / "dev_results.v1.json"
with open(path) as _f:
    r = json.load(_f)["datasets"]
for n, d in r.items():
    if n == "ham":
        print("\n== ham", json.dumps(d["reliability"], default=float))
        continue
    print(f"\n== {n} P={d['n_persons']} I={d['n_items']} shares:", {k: round(v, 3) for k, v in d["variance_shares"].items()})
    P1 = d["P1"]
    qs = sorted({int(k.split("@")[1]) for k in P1})
    models = sorted({k.split("@")[0] for k in P1})
    print("   revealed q:           " + "  ".join(f"{q:>5}" for q in qs))
    for m in models:
        print(f"   {m:22s}" + "  ".join(f"{P1[f'{m}@{q}']['concordance']:.3f}" if f"{m}@{q}" in P1 else "  -  " for q in qs))
    qm = d["P1_qmax"]
    for m in models:
        row = P1[f"{m}@{qm}"]
        if "gain_vs_pop" in row:
            print(f"     gain {m:20s}@{qm}: {row['gain_vs_pop']:+.3f} CI [{row['gain_ci'][0]:+.3f},{row['gain_ci'][1]:+.3f}]  pick {row['pick_capture']:.2f}  rmse {row['rmse']:.2f}")
    print(f"     pop: pick {P1[f'pop@{qm}']['pick_capture']:.2f} rmse {P1[f'pop@{qm}']['rmse']:.2f} | null cf gain:", {k: round(v, 4) for k, v in d["P1_null_cf"].items()})
    for fs, p2 in d["P2"].items():
        u, q = p2["vs_unknown"], p2["q_all"]
        g = lambda k: f"{u[k]['concordance']:.3f}[{u[k]['ci'][0]:.3f},{u[k]['ci'][1]:.3f}]"
        print(f"   P2[{fs}] feat_mean {g('feat_mean@0')} | personal-only {g(f'unknown+personal@{q}')} | feat+personal {g(f'feat_mean+personal@{q}')} | others_mean {g('others_mean@0')} | others+personal {g(f'others_mean+personal@{q}')} | null {p2['null_personal']['null_mean']:+.3f}±{p2['null_personal']['null_sd']:.3f}")
