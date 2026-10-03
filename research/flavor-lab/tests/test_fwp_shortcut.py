import pandas as pd

from flavorlab.experiments.fwp_shortcut import components, group_folds, purity


def _toy() -> pd.DataFrame:
    return pd.DataFrame({
        "wine": ["w1", "w2", "w1", "w3", "w4", "w4"],
        "recipe": ["r1", "r1", "r2", "r3", "r4", "r5"],
        "y": [1, 1, 0, 0, 1, 0],
    })


def test_purity_counts_single_label_groups():
    p = purity(_toy(), "recipe")
    assert (p["all_yes"], p["all_no"], p["mixed"]) == (2, 3, 0)
    w = purity(_toy(), "wine")
    assert (w["mixed"], w["rows_in_mixed"]) == (2, 4)  # w1 and w4 each carry both labels


def test_components_join_wines_through_shared_recipes():
    g = components(_toy())
    # {w1,w2,r1,r2}, {w3,r3}, {w4,r4,r5}
    assert g["n_components"] == 3 and g["largest_rows"] == 3


def test_a_recipe_never_sits_on_both_sides_of_a_fold():
    groups = pd.Series([f"r{i % 37}" for i in range(400)])
    for tr, te in group_folds(groups):
        assert not set(groups.iloc[tr]) & set(groups.iloc[te])
