"""C-menu mask and the baseline ladder."""

import pandas as pd
import pytest

from flavorlab.baselines import Ladder
from flavorlab.conditions import draw_mask, freeze_mask, inputs
from flavorlab.splits import SplitError

JOINT = {"region=0,grape=0": 0.2, "region=0,grape=1": 0.0, "region=1,grape=0": 0.55, "region=1,grape=1": 0.25}


def test_mask_is_seeded_and_follows_the_measured_joint():
    ids = pd.Series([f"u{i}" for i in range(20000)])
    a, b = draw_mask(ids, JOINT, 7), draw_mask(ids, JOINT, 7)
    assert a == b and a != draw_mask(ids, JOINT, 8)
    grape = sum(v["grape"] for v in a.values()) / len(a)
    region = sum(v["region"] for v in a.values()) / len(a)
    assert abs(grape - 0.25) < 0.01 and abs(region - 0.80) < 0.01
    assert not any(v["grape"] and not v["region"] for v in a.values())  # the joint forbids grape without region


def test_frozen_mask_is_never_overwritten(tmp_path):
    ids = pd.Series([f"u{i}" for i in range(50)])
    freeze_mask("m", ids, JOINT, seed=1, splits_dir=tmp_path)
    with pytest.raises(SplitError, match="does not reproduce"):
        freeze_mask("m", ids, JOINT, seed=2, splits_dir=tmp_path)


def test_conditions_show_only_their_fields():
    row = pd.Series({"url": "u", "title": "T", "type": "white", "country": "Italy", "region": ["Veneto"],
                     "grapes": ["Garganega"], "alcohol": 12.0})
    assert set(inputs(row, "C-title")) == {"title", "type"}
    assert "abv" in inputs(row, "C-full")
    menu = inputs(row, "C-menu", {"u": {"region": True, "grape": False}})
    assert "region" in menu and "grapes" not in menu and "abv" not in menu


def test_ladder_shrinks_rare_grapes_to_their_type():
    types = pd.Series(["white"] * 9 + ["red"] * 6)
    grapes = pd.Series(["riesling"] + [None] * 8 + [None] * 6)
    y = pd.Series(["sweet+"] + ["dry"] * 8 + ["dry"] * 6)
    lad = Ladder(types, grapes, y)
    assert lad.predict("L1", ["white"], ["riesling"], alpha=30) == ["dry"]   # one wine cannot outvote the type
    assert lad.predict("L1", ["white"], ["riesling"], alpha=0.1) == ["sweet+"]
    assert lad.predict("L1", ["white"], ["unseen"]) == lad.predict("L0t", ["white"], [None])


def test_balanced_rule_can_name_a_minority_class():
    types = pd.Series(["white"] * 10 + ["rose"] * 10)
    y = pd.Series(["dry"] * 9 + ["sweet+"] + ["dry"] * 4 + ["sweet+"] * 6)
    lad = Ladder(types, pd.Series([None] * 20), y)
    assert lad.predict("L0t", ["rose"], [None]) == ["sweet+"]
    assert lad.predict("L0", ["rose"], [None]) == ["dry"]
    assert lad.predict("L0t", ["white"], [None], rule="balanced") == ["dry"]


def test_balanced_rule_flips_a_class_that_beats_its_prior():
    # white is 6 dry / 4 sweet+, but sweet+ is only 20% overall: argmax says dry, balanced says sweet+.
    types = pd.Series(["white"] * 10 + ["rose"] * 10)
    y = pd.Series(["dry"] * 6 + ["sweet+"] * 4 + ["dry"] * 10)
    lad = Ladder(types, pd.Series([None] * 20), y)
    assert lad.predict("L0t", ["white"], [None]) == ["dry"]
    assert lad.predict("L0t", ["white"], [None], rule="balanced") == ["sweet+"]
