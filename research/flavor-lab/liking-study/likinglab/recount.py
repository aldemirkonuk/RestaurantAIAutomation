"""A recount of the headline result that shares no code with the rest of this package.

The pipeline says: on four coffees tasted blind, recommending the crowd favourite ranks a
stranger's pairs right about 56% of the time, and knowing what they say they like adds a lot.
This file re-derives both with nothing but group averages: split the people in half at
random, average the scores of the training half (a) overall and (b) within each answer to
ONE question, "what roast level do you prefer?", and use those averages to rank the four
coffees for every person in the other half. No model, no imports from likinglab.

If the pipeline leaked a test person's scores into its predictions, its numbers would sit
well above this recount. The recount uses one question where the pipeline uses six, so it
should come out a little lower, not higher.

    python3.11 -I likinglab/recount.py        -> results/recount.v1.json
"""
import json
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "results" / "recount.v1.json"
MIN_GROUP = 20


def pair_score(pred: np.ndarray, actual: np.ndarray) -> float:
    right = total = 0.0
    k = actual.shape[1]
    for i in range(k):
        for j in range(i + 1, k):
            da, dp = actual[:, i] - actual[:, j], pred[:, i] - pred[:, j]
            counted = da != 0
            right += ((np.sign(da) == np.sign(dp)) & counted).sum() + 0.5 * ((dp == 0) & counted).sum()
            total += counted.sum()
    return float(right / total)


def main(reps: int = 200, seed: int = 7) -> dict:
    c = pd.read_csv(ROOT / "data" / "raw" / "tidytuesday_coffee" / "coffee_survey.csv")
    cols = [f"coffee_{x}_personal_preference" for x in "abcd"]
    c = c.dropna(subset=cols).reset_index(drop=True)
    Y = c[cols].to_numpy(float)
    answer = c["roast_level"].fillna("no answer").to_numpy()
    rng = np.random.default_rng(seed)
    rows = []
    for _ in range(reps):
        test = rng.random(len(Y)) < 0.5
        train = ~test
        crowd = np.tile(Y[train].mean(0), (int(test.sum()), 1))
        by_answer = crowd.copy()
        for a in np.unique(answer[train]):
            same = answer == a
            if (same & train).sum() >= MIN_GROUP:
                by_answer[same[test]] = Y[same & train].mean(0)
        rows.append((pair_score(crowd, Y[test]), pair_score(by_answer, Y[test])))
    r = np.array(rows)
    lift = r[:, 1] - r[:, 0]
    out = {"what": "Group averages only: half the people set the averages, the other half are ranked. No code shared with the pipeline.",
           "people": int(len(Y)), "random_halvings": reps, "question_used": "roast_level (one question)",
           "crowd_favourite_score": float(r[:, 0].mean()), "one_question_score": float(r[:, 1].mean()),
           "lift": float(lift.mean()), "lift_lowest_halving": float(lift.min()), "lift_highest_halving": float(lift.max())}
    import importlib.util  # load stamp.py by path only: this script shares no ANALYSIS code and runs under -I
    sp = importlib.util.spec_from_file_location("_stamp", ROOT / "likinglab" / "stamp.py")
    st = importlib.util.module_from_spec(sp); sp.loader.exec_module(st)
    st.stamp(OUT, out, [Path(__file__).resolve(), ROOT / "likinglab" / "stamp.py"], ROOT / "data" / "MANIFEST.json")
    return out


if __name__ == "__main__":
    print(json.dumps(main(), indent=1))
