import numpy as np

from likinglab import core as C, mechanism as M


def _toy(slope_sd, scale=(1.0, 1.0), seed=0, nP=200, nI=16):
    """The crowd likes property 0. Guests differ in their slope on property 1, and in how wide a scale they use."""
    rng = np.random.default_rng(seed)
    x = M._z(rng.normal(size=(nI, 2)))
    taste = x[:, 0] + rng.normal(0, slope_sd, (nP, 1)) * x[:, 1] + rng.normal(0, 1, (nP, nI))
    Y = 5 + rng.uniform(*scale, (nP, 1)) * taste
    return C.Dataset("toy", Y, list(range(nP)), list(range(nI))), x


def test_trait_finds_a_planted_personal_slope():
    ds, X = _toy(1.0)
    r = M.trait(ds, ["liked by all", "personal"], X, n_split=60, n_perm=10)["properties"]["personal"]
    assert r["beats_shuffled_scores"] and r["share_of_random_directions_at_or_above"] < 0.01 and r["half_to_half_r"] > 0.3


def test_trait_is_quiet_when_guests_share_one_taste():
    ds, X = _toy(0.0)
    r = M.trait(ds, ["liked by all", "personal"], X, n_split=60, n_perm=10)["properties"]["personal"]
    assert abs(r["half_to_half_r"]) < 0.15


def test_trait_ignores_guests_who_only_use_a_narrow_scale():
    ds, X = _toy(0.0, scale=(0.2, 2.0))
    t = M.trait(ds, ["liked by all", "personal"], X, n_split=60, n_perm=10)
    assert abs(t["properties"]["personal"]["half_to_half_r"]) < 0.15
    assert t["follows_the_crowd"]["share_of_guests_below_zero"] < 0.05      # nobody here ranks against the crowd


def test_explanation_adds_up():
    ds, X = _toy(1.0)
    e = M.explain(ds, ["a", "b"], X, person=3, target=5)
    assert abs(sum(e["contributions"].values()) - e["predicted"]) < 1e-9


def test_six_items_are_reported_as_not_testable():
    ds, X = _toy(1.0, nI=6)
    assert "not_testable" in M.trait(ds, ["a", "b"], X, n_split=10, n_perm=2)
