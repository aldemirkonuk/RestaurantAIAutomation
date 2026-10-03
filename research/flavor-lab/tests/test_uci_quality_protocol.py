import numpy as np
import pandas as pd

from flavorlab.experiments.uci_quality import ece, holdout_split


def test_holdout_never_splits_a_group():
    groups = pd.Series(["a", "a", "b", "c", "c", "c", "d", "e", "f", "g"] * 3)
    held = holdout_split(groups, frac=0.3, seed=1)
    for g in groups.unique():
        assert len(set(held[(groups == g).to_numpy()])) == 1  # all in or all out


def test_holdout_is_deterministic_and_seed_sensitive():
    groups = pd.Series([f"g{i}" for i in range(200)])
    a, b = holdout_split(groups, seed=7), holdout_split(groups, seed=7)
    assert (a == b).all() and a.sum() == 40
    assert not (a == holdout_split(groups, seed=8)).all()


def test_ece_is_zero_when_calibrated_and_large_when_not():
    rng = np.random.default_rng(0)
    p = rng.uniform(0, 1, 20000)
    y = (rng.uniform(0, 1, 20000) < p).astype(int)
    assert ece(y, p)[0] < 0.02
    assert ece(y, np.clip(p + 0.3, 0, 1))[0] > 0.2
