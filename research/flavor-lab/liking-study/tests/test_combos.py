"""The credit split must add up, and an index that changes nothing must get nothing."""
import itertools

import numpy as np

from likinglab import combos as K
from likinglab import protocols as P


def _acc(n, atoms, q, score):
    """An Acc holding, for every subset of indexes, per-person (right pairs, pairs)."""
    acc = P.Acc(n)
    players = list(atoms) + [K.TASTE]
    rng = np.random.default_rng(0)
    pairs = rng.integers(1, 4, size=n).astype(float)
    for r in range(len(players) + 1):
        for S in map(frozenset, itertools.combinations(players, r)):
            a = np.zeros((n, 6))
            a[:, 1] = pairs
            a[:, 0] = pairs * score(S)
            acc.d[K._key(S, atoms, q)] = a
    return acc


def test_credits_sum_to_the_total_lift():
    atoms = ["a", "b"]
    worth = {"a": 0.05, "b": 0.02, K.TASTE: 0.04}
    acc = _acc(50, atoms, 2, lambda S: 0.55 + sum(worth[p] for p in S) + (0.03 if {"a", K.TASTE} <= S else 0.0))
    out = K.shapley(acc, atoms, 2, boot=50)
    total = out["total_lift"]["value"]
    assert abs(total - (0.05 + 0.02 + 0.04 + 0.03)) < 1e-9
    assert abs(sum(c["lift_credit"] for c in out["credit"].values()) - total) < 1e-9
    assert abs(out["credit"]["b"]["lift_credit"] - 0.02) < 1e-9          # b interacts with nothing
    assert abs(out["credit"]["a"]["lift_credit"] - (0.05 + 0.015)) < 1e-9  # the shared 0.03 is halved


def test_an_index_that_changes_nothing_gets_nothing():
    atoms = ["a", "idle"]
    acc = _acc(40, atoms, 2, lambda S: 0.6 + (0.1 if "a" in S else 0.0))
    out = K.shapley(acc, atoms, 2, boot=50)
    assert abs(out["credit"]["idle"]["lift_credit"]) < 1e-12
    assert abs(out["credit"][K.TASTE]["lift_credit"]) < 1e-12
    assert abs(out["credit"]["a"]["lift_credit"] - 0.1) < 1e-9
