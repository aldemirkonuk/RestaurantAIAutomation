#!/usr/bin/env python3
"""Test the pass rules and the blame method of ADR 0439 on made-up cases.

Nothing here reads Mudavym data. It answers two design questions:

1. When does a change go live? Compares "21 wins of 30" with a rule that
   uses the size of each difference and may look several times.
2. Which step gets fixed first? Compares "the step with most errors" with
   blame found by replaying cases with steps corrected (Shapley values).

Run: python3 scripts/grading_pass_marks.py
"""
from itertools import combinations
from math import factorial

import numpy as np

SEED = 434
LOOKS = (30, 60, 120, 240, 480)
FALSE_PASS = 0.01
STEPS = 5


def diffs(rng, effect, runs, n, heavy):
    """Paired score gains (new minus old), spread 1, mean `effect`."""
    noise = rng.standard_t(4, (runs, n)) / np.sqrt(2) if heavy else rng.standard_normal((runs, n))
    return noise + effect


def z_at_looks(x):
    return np.stack([x[:, :n].mean(1) / (x[:, :n].std(1, ddof=1) / np.sqrt(n)) for n in LOOKS], 1)


def pass_rules(rng):
    runs = 20_000
    half = runs // 2
    null = np.concatenate([z_at_looks(diffs(rng, 0, half, LOOKS[-1], h)) for h in (False, True)])
    line = float(np.quantile(null.max(1), 1 - FALSE_PASS))
    print(f"\n1. PASS RULES  looks at {LOOKS}, line z > {line:.2f} at every look")
    print("gain(SD)  noise   21of30  new-rule  median pairs when passed")
    for effect in (0.0, 0.1, 0.2, 0.3, 0.5, -0.2):
        for heavy in (False, True):
            x = diffs(rng, effect, half, LOOKS[-1], heavy)
            old = ((x[:, :30] > 0).sum(1) >= 21).mean()
            hit = z_at_looks(x) > line
            passed = hit.any(1)
            med = np.median(np.array(LOOKS)[hit.argmax(1)[passed]]) if passed.any() else float("nan")
            print(f"{effect:7.1f}  {'heavy' if heavy else 'normal'}  {old:6.1%}  {passed.mean():7.1%}  {med:8.0f}")


SUBSETS = [frozenset(c) for k in range(STEPS + 1) for c in combinations(range(STEPS), k)]


def loss(fault, size, clash, fixed):
    live = fault.copy()
    live[:, list(fixed)] = 0
    return live @ size + np.einsum("ci,ij,cj->c", live, clash, live)


def blame_test(rng, worlds=2000, cases=100, replay_noise=0.5):
    names = ("random step", "most errors", "fix-one replay", "Shapley replay")
    hits, kept = np.zeros(4), np.zeros(4)
    for _ in range(worlds):
        rate = rng.uniform(0.01, 0.3, STEPS)
        size = rng.lognormal(4, 1, STEPS)
        clash = np.triu(rng.lognormal(3, 1, (STEPS, STEPS)), 1)
        # expected dollars saved by fixing one step, exact
        pair = clash * np.outer(rate, rate)
        gain = rate * size + pair.sum(0) + pair.sum(1)
        fault = (rng.random((cases, STEPS)) < rate).astype(float)
        value = {}
        for s in SUBSETS:
            true = loss(fault, size, clash, s)
            value[s] = (true * (1 + replay_noise * rng.standard_normal(cases))).mean()
        one = np.array([value[frozenset()] - value[frozenset([i])] for i in range(STEPS)])
        shap = np.zeros(STEPS)
        for i in range(STEPS):
            for s in SUBSETS:
                if i not in s:
                    w = factorial(len(s)) * factorial(STEPS - len(s) - 1) / factorial(STEPS)
                    shap[i] += w * (value[s] - value[s | {i}])
        picks = (rng.integers(STEPS), fault.mean(0).argmax(), one.argmax(), shap.argmax())
        for k, p in enumerate(picks):
            hits[k] += p == gain.argmax()
            kept[k] += gain[p] / gain.max()
    print(f"\n2. WHICH STEP FIRST  {worlds} made-up agents, {cases} cases each, replay noise {replay_noise:.0%}")
    print("method            picks the best step   share of best possible saving")
    for k, n in enumerate(names):
        print(f"{n:16}  {hits[k] / worlds:12.0%}  {kept[k] / worlds:20.0%}")


if __name__ == "__main__":
    generator = np.random.default_rng(SEED)
    pass_rules(generator)
    blame_test(generator)
    blame_test(generator, cases=30)
