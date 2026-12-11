"""How many tasters a four-item blind tasting needs (for the tasting protocol, ADR 0364).

Draws N people at random from the four-coffee set, runs the study's own pipeline on them
(stated preference against the crowd favourite, ranking all four coffees for people the
method has not seen, 5-fold), and repeats. For each N it reports:

  - the lift found on average, which shrinks when few guests are there to learn from;
  - how much the lift varies from one draw of N people to the next;
  - how often the 95% range excludes zero, i.e. the chance a tasting of N people would
    show an effect as large as coffee's;
  - the smallest true lift that N people would show four times in five (2.8 x the spread).

It assumes the new list behaves like the coffee list: same spread per person, four items.

    python3.11 -m likinglab.tasting_power [--fast]   -> results/tasting_power.v1.json
"""
import json
from . import stamp
import sys
from pathlib import Path

import numpy as np

from . import broad as B, core as C, protocols as P

OUT = Path(__file__).resolve().parent.parent / "results" / "tasting_power.v1.json"


def main(fast: bool = False, sizes=(60, 120, 180, 250, 350, 500), seed: int = 3) -> dict:
    draws = 12 if fast else 80
    cof = B.load_coffee()
    stated = cof.extra["blocks"]["stated"]
    rng = np.random.default_rng(seed)
    out = {"what": "Sub-samples of the four-coffee tasting, analysed as a new tasting of that size would be.",
           "assumption": "the new list has the same per-person spread as the coffee list and four items",
           "draws_per_size": draws, "sizes": {}}
    for n in sizes:
        lifts, found = [], 0
        for s in range(draws):
            idx = rng.choice(cof.n_persons, size=n, replace=False)
            sub = C.Dataset("sub", cof.Y[idx], [cof.persons[i] for i in idx], cof.items, scale=cof.scale)
            sub.extra["blocks"] = {"stated": stated[idx]}
            d = P.learning_curve(sub, reps=1, seed=500 + s, m=4, q_grid=(0,)).summary("pop", boot=1000)["pop+stated@0"]
            lifts.append(d["gain_vs_pop"])
            found += d["gain_ci"][0] > 0
        sd = float(np.std(lifts, ddof=1))
        out["sizes"][str(n)] = {"mean_lift": float(np.mean(lifts)), "spread_of_lift": sd,
                                "share_of_draws_showing_an_effect": found / draws,
                                "smallest_lift_shown_4_times_in_5": 2.8 * sd}
        print(n, out["sizes"][str(n)], flush=True)
    stamp.write(OUT, out, __file__)
    return out


if __name__ == "__main__":
    main("--fast" in sys.argv)
