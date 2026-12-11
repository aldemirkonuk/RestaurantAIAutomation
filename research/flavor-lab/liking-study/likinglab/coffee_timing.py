"""The coffee questions split by where they sit in the survey (review fix 6).

The first pass put 12 kinds of question into one "habits" block and called it "how often
they have it". The survey file's column order shows that only four of them sit before the
tasting section (expertise, cups a day, how they brew, where they drink); the rest (spending,
equipment, what they would pay, why they drink, whether they know where their coffee comes
from, working from home) sit after it, as do all demographics except age. A question answered
after tasting could be coloured by the tasting, so the two halves are measured separately.

Column order is the only evidence of timing used here: the survey's own description of when
each question was shown was not found. Same people, same splits and same scoring as broad.py.

    python3.11 -m likinglab.coffee_timing [--fast]   -> results/coffee_timing.v1.json
"""
import json
from . import stamp
import sys
from pathlib import Path

import numpy as np

from . import broad as B, protocols as P

OUT = Path(__file__).resolve().parent.parent / "results" / "coffee_timing.v1.json"
BEFORE = ["cups", "where_drink", "brew", "expertise"]
AFTER = ["wfh", "total_spend", "why_drink", "taste", "know_source", "most_paid", "most_willing", "value_cafe",
         "spent_equipment", "value_equipment"]


def main(fast: bool = False) -> dict:
    cof = B.load_coffee()
    c = cof.extra["frame"]
    cols = list(c.columns)
    first_taste = cols.index("coffee_a_bitterness")
    assert all(cols.index(x) < first_taste for x in BEFORE) and all(cols.index(x) > first_taste for x in AFTER)
    before = np.hstack([c[["expertise"]].to_numpy(float), B._dummies(c, ["cups"]),
                        B._flags(c["brew"], {"pourover": "Pour over", "french": "French press", "espresso": "Espresso",
                                             "machine": "Mr. Coffee", "pod": "Pod/capsule", "instant": "Instant",
                                             "b2c": "Bean-to-cup", "cold": "Cold brew", "extract": "Cometeer"}),
                        B._flags(c["where_drink"], {"home": "At home", "office": "At the office", "go": "On the go",
                                                    "cafe": "At a cafe"})])
    after = np.hstack([B._dummies(c, ["total_spend", "most_paid", "most_willing", "spent_equipment", "value_cafe",
                                      "value_equipment", "know_source", "taste", "wfh"]),
                       B._flags(c["why_drink"], {"taste": "tastes good", "caffeine": "need the caffeine",
                                                 "ritual": "need the ritual"})])
    stated = cof.extra["blocks"]["stated"]
    cof.extra["blocks"] = {"habits_before": before, "habits_after": after, "stated": stated,
                           "stated+habits_before": np.hstack([stated, before])}
    d = P.learning_curve(cof, reps=3 if fast else 20, seed=0, m=2, q_grid=(0,)).summary("pop")
    out = {"what": "Lift over the crowd favourite on the four coffees, by where the questions sit in the survey file.",
           "timing_evidence": "column order of the survey file only", "people": cof.n_persons,
           "questions_before_tasting": BEFORE, "questions_after_tasting": AFTER,
           "crowd_favourite_score": d["pop@0"]["concordance"],
           "lifts": {k.split("@")[0][4:]: {"lift": v["gain_vs_pop"], "range": v["gain_ci"]}
                     for k, v in d.items() if k.startswith("pop+")}}
    stamp.write(OUT, out, __file__)
    return out


if __name__ == "__main__":
    print(json.dumps(main("--fast" in sys.argv)["lifts"], indent=1))
