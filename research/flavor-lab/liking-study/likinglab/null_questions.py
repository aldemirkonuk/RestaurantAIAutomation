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
import sys
from pathlib import Path

from . import broad, protocols as P

OUT = Path(__file__).resolve().parent.parent / "results" / "null_questions.v1.json"
CASES = (("pop+stated", 0), ("pop+habits", 0), ("pop+demo", 0), ("pop+stated+habits+demo", 0), ("cf+stated", 2))


def main(fast: bool = False) -> dict:
    n_perm = 10 if fast else 100
    cof = broad.load_coffee()
    out = {"what": "Lift over the crowd favourite when each person's scores are scrambled across the four coffees. "
                   "Questions are left as answered. A method that invents nothing gives about zero.",
           "people": cof.n_persons, "n_perm": n_perm, "cases": {}}
    for model, q in CASES:
        out["cases"][f"{model}@{q}"] = P.null_gain(cof, model, q, n_perm=n_perm, reps=1, m=2)
        print(model, q, out["cases"][f"{model}@{q}"], flush=True)
    OUT.write_text(json.dumps(out, indent=1) + "\n")
    return out


if __name__ == "__main__":
    main("--fast" in sys.argv)
