"""Shuffled-data check for the question-based lifts on the four coffees.

The first pass ran the shuffled check for own tastings only (broad.py drops the question
blocks before calling null_gain). The independent review (REVIEW.md) asked for the same
check on the lifts the findings lean on most: stated preference, habits, demographics, all
three together, and stated preference on top of two own tastings.

Each person's four scores are scrambled across the four coffees, the questions are left as
answered, and the whole pipeline is rerun. Any lift that survives is produced by the method.

    python3.11 -m likinglab.null_questions [--fast]   -> results/null_questions.v1.json
"""
import json
from . import stamp
import sys
from pathlib import Path

from . import broad, protocols as P

OUT = Path(__file__).resolve().parent.parent / "results" / "null_questions.v1.json"
CASES = (("pop+stated", 0), ("pop+habits", 0), ("pop+demo", 0), ("pop+stated+habits+demo", 0), ("cf+stated", 2))


def main(fast: bool = False) -> dict:
    n_perm = 10 if fast else 100
    reps = 3 if fast else 20       # the repeat count of the coffee lifts these floors are read against (broad.py, coffee_timing.py)
    cof = broad.load_coffee()
    out = {"what": "Lift over the crowd favourite when each person's scores are scrambled across the four coffees. "
                   "Questions are left as answered. A method that invents nothing gives about zero.",
           "people": cof.n_persons, "n_perm": n_perm, "reps": reps, "cases": {}}
    for model, q in CASES:
        out["cases"][f"{model}@{q}"] = P.null_gain(cof, model, q, n_perm=n_perm, reps=reps, m=2)
        print(model, q, out["cases"][f"{model}@{q}"], flush=True)
    stamp.write(OUT, out, __file__)
    return out


def others(fast: bool = False) -> dict:
    """The same check for every other dataset that has question blocks (owed after the review).

    One pipeline run per shuffle scores all of a dataset's question blocks at once, with no
    own tastings used (q = 0). Protocol settings match coverage.py and run_dev.py.
    """
    import numpy as np
    from . import core as C, coverage as V, floor as F
    n_perm = 10 if fast else 100
    jobs = [("wine", V.load_wine, 2), ("beer", V.load_beer, None), ("rtd", V.load_rtd, 2),
            ("multicat:16 products", V.load_multicat, None), ("multicat:categories", lambda: V.load_multicat(level="category"), 2)]
    jobs += [(f"multicat:{c}", (lambda c=c: V.load_multicat(category=c)), 2) for c in ("Chocolate", "Crisp", "Guacamole", "IceTea")]
    jobs += [("carrot", lambda: C.load("carrot"), None), ("ham", lambda: C.load("ham"), None)]
    out = {"what": "Lift over the crowd favourite from each question block when each person's scores are scrambled "
                   "across the items. Questions are left as answered. No own tastings are used.",
           "n_perm": n_perm, "datasets": {}}
    reps = 4 if fast else 40       # the repeat count of coverage.py / run_dev.py, which these floors are read against
    out["reps"] = reps
    for name, load, m in jobs:
        ds = load()

        def score(Y, r, s, ds=ds, m=m):
            acc = P.learning_curve(ds, reps=r, seed=s, Y=Y, q_grid=(0,), m=m)
            b = acc.d[("pop", 0)]
            g = {mod[4:]: a[:, 0].sum() / a[:, 1].sum() - b[:, 0].sum() / b[:, 1].sum()
                 for (mod, q), a in acc.d.items() if mod.startswith("pop+")}
            return g, F.design_hash(ds.n_persons, ds.n_items, sorted(g), m)

        r = F.run_with_floor_multi(score, ds.Y, P.permuted, n_shuffles=n_perm, reps=reps, seed=7)
        out["datasets"][name] = {"people": ds.n_persons, "result": r["result"], "blocks": {
            k: {"null_mean": f["mean"], "null_q975": f["q975"], "null_max": f["max"], "_floor": True,
                "repeats_per_shuffle": f["repeats_per_shuffle"], "pair_set": f["pair_set"]}
            for k, f in r["floors"].items()}}
        print(name, {k: round(v["null_max"], 3) for k, v in out["datasets"][name]["blocks"].items()}, flush=True)
    stamp.write(OUT.parent / "null_questions_other.v1.json", out, __file__)
    return out


if __name__ == "__main__":
    others("--fast" in sys.argv) if "--others" in sys.argv else main("--fast" in sys.argv)
