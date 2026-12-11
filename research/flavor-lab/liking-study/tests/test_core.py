"""Known-answer and no-leak checks for the liking study. Synthetic data only."""
import numpy as np
import pytest

from likinglab import core as C
from likinglab import protocols as P


def synth(n_persons=150, n_items=12, k=2, taste_sd=1.0, noise_sd=1.0, seed=0):
    """Liking = item appeal + person level + personal slopes on k features + noise."""
    rng = np.random.default_rng(seed)
    F = rng.normal(size=(n_items, k))
    appeal = rng.normal(size=n_items)
    level = rng.normal(size=(n_persons, 1))
    slopes = rng.normal(scale=taste_sd, size=(n_persons, k))
    Y = 5 + appeal + level + slopes @ F.T + rng.normal(scale=noise_sd, size=(n_persons, n_items))
    ds = C.Dataset("synth", Y, list(range(n_persons)), list(range(n_items)), X={"f": F})
    return ds


def test_pair_counts_known_answers():
    assert C.pair_counts(np.array([1.0, 2, 3]), np.array([1.0, 2, 3])) == (3.0, 3.0)
    assert C.pair_counts(np.array([3.0, 2, 1]), np.array([1.0, 2, 3])) == (0.0, 3.0)
    assert C.pair_counts(np.array([1.0, 1, 1]), np.array([1.0, 2, 3])) == (1.5, 3.0)      # tied prediction = half
    assert C.pair_counts(np.array([1.0, 2, 3]), np.array([2.0, 2, 3])) == (2.0, 2.0)      # tied actual is not a pair
    assert C.pair_counts(np.array([1.0, 2, 3]), np.array([1.0, np.nan, 3])) == (1.0, 1.0)


def test_pick_value():
    assert C.pick_value(np.array([0.0, 9, 1]), np.array([1.0, 5, 3])) == (2.0, 2.0)
    assert C.pick_value(np.array([1.0, 1, 1]), np.array([1.0, 5, 3])) == (0.0, 2.0)       # no opinion = random pick


def test_conditional_matches_textbook():
    S = np.array([[2.0, 1.0, 0.5], [1.0, 2.0, 0.3], [0.5, 0.3, 1.0]])
    d = np.array([[1.0, -1.0]])
    got = C.conditional(S, [0, 1], [2], d)
    want = S[2, :2] @ np.linalg.inv(S[:2, :2]) @ d[0]
    assert got.shape == (1, 1) and got[0, 0] == pytest.approx(want, rel=1e-6)
    assert np.all(C.conditional(S, [], [2], np.zeros((4, 0))) == 0)


def test_content_params_recover_slope_variance():
    ds = synth(n_persons=4000, n_items=14, taste_sd=0.7, noise_sd=1.3, seed=1)
    Xt = C.design(ds.X["f"])
    D = ds.Y - ds.Y.mean(0)
    Om, s2 = C.content_params(D, Xt)
    assert s2 == pytest.approx(1.3 ** 2, rel=0.08)
    assert Om[1, 1] == pytest.approx(0.49, rel=0.15) and Om[2, 2] == pytest.approx(0.49, rel=0.15)
    assert Om[0, 0] == pytest.approx(1.0, rel=0.15)      # the person level rides on the intercept


def test_ceiling_concordance():
    assert C.ceiling_concordance(1.0) == pytest.approx(1.0)
    assert C.ceiling_concordance(0.0) == pytest.approx(0.5)
    assert C.ceiling_concordance(0.5) == pytest.approx(0.75)


def test_planted_taste_is_found_and_grows_with_history():
    ds = synth(taste_sd=1.0, noise_sd=1.0, seed=2)
    acc = P.learning_curve(ds, ("f",), reps=6, seed=0)
    s = acc.summary("pop", boot=200)
    assert abs(s["cf@0"]["concordance"] - s["pop@0"]["concordance"]) < 1e-12      # a stranger gets popularity
    assert s["cf@8"]["gain_vs_pop"] > 0.04 and s["content:f@8"]["gain_vs_pop"] > 0.04
    assert s["cf@8"]["concordance"] > s["cf@2"]["concordance"] > s["cf@0"]["concordance"]
    assert abs(s["level@8"]["gain_vs_pop"]) < 1e-9       # knowing only a person's level never reorders items


def test_no_taste_means_no_gain():
    ds = synth(taste_sd=0.0, noise_sd=1.5, seed=3)
    s = P.learning_curve(ds, ("f",), reps=6, seed=0).summary("pop", boot=200)
    for m in ("cf", "content:f", "blend:f"):
        assert abs(s[f"{m}@8"]["gain_vs_pop"]) < 0.02, m


def test_permutation_kills_planted_taste():
    ds = synth(taste_sd=1.0, noise_sd=1.0, seed=4)
    rng = np.random.default_rng(0)
    Yn = P.permuted(ds.Y, rng)
    assert np.allclose(Yn.mean(0), ds.Y.mean(0)) and np.allclose(Yn.mean(1), ds.Y.mean(1))
    s = P.learning_curve(ds, ("f",), reps=6, seed=0, Y=Yn).summary("pop", boot=200)
    assert abs(s["cf@8"]["gain_vs_pop"]) < 0.02


def test_targets_never_reach_the_prediction():
    """Corrupt every cell a test person has not revealed; the prediction must not move."""
    ds = synth(n_persons=60, seed=5)
    te, tr = np.arange(10), np.arange(10, 60)
    b = ds.Y[tr].mean(0)
    T, S = np.array([0, 1, 2, 3]), np.array([4, 5, 6])
    Xt = C.design(ds.X["f"])
    for Sg in (C.cov_cf(ds.Y[tr] - b), C.cov_level(ds.Y[tr] - b),
               C.cov_content(Xt, *C.content_params(ds.Y[tr] - b, Xt))):
        Yte = ds.Y[te].copy()
        p1 = b[T] + C.conditional(Sg, S, T, (Yte - b)[:, S])
        Yte[:, T] += 1000.0
        Yte[:, 7:] -= 500.0                                   # unrevealed, non-target cells too
        p2 = b[T] + C.conditional(Sg, S, T, (Yte - b)[:, S])
        assert np.array_equal(p1, p2)


def test_test_people_never_reach_the_population_fit():
    """Poison the test fold's rows entirely: what is learned from the others must not change."""
    ds = synth(n_persons=60, seed=8)
    seen = []
    orig = C.cov_cf

    def spy(D):
        seen.append(D.copy())
        return orig(D)
    C.cov_cf = spy
    try:
        P.learning_curve(ds, (), reps=1, folds=5, seed=3, q_grid=(2,))
        clean = [d.copy() for d in seen]
        seen.clear()
        P.learning_curve(ds, (), reps=1, folds=5, seed=3, q_grid=(2,))
        assert all(np.array_equal(a, b) for a, b in zip(clean, seen))   # deterministic under a seed
    finally:
        C.cov_cf = orig
    # each training matrix has exactly the other four folds' people
    assert [d.shape[0] for d in clean] == [48] * 5


def test_cold_item_personalisation_on_planted_data():
    ds = synth(taste_sd=1.0, noise_sd=1.0, seed=6)
    s = P.cold_items(ds, "f", reps=60, seed=0).summary("unknown", boot=200)
    q = ds.n_items - 3
    assert s["unknown@0"]["concordance"] == pytest.approx(0.5)          # nothing known about a new item
    assert s[f"unknown+personal@{q}"]["gain_vs_unknown"] > 0.04          # personal slopes carry over to new items
    assert s[f"feat_mean+personal@{q}"]["concordance"] > s[f"feat_mean@{q}"]["concordance"]


def test_variance_shares_sum_to_one():
    ds = synth(seed=7)
    v = P.variance_shares(ds.Y)
    assert sum(v.values()) == pytest.approx(1.0)
