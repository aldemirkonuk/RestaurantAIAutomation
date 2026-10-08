"""Every M0 report and baseline is computed on dev rows only.

The frames here are synthetic. Their test rows carry a sentinel in every label and string column, so a
dropped dev filter shows up as a sentinel in the output or as an output that differs from the one computed
on the dev rows alone. No real test row is read.
"""

import hashlib
import json

import numpy as np
import pandas as pd
import pytest

from flavorlab import baselines, m0, wfc
from flavorlab.baselines import dev_ladder
from flavorlab.provenance import sha256_of
from flavorlab.sources import SOURCES, raw_path
from flavorlab.splits import load_split, partition_mask

SENTINEL = "SENTINEL"
LABEL_COLUMNS = ("title", "f1", "f1_v1", "f1_eu_band", "f1_basis", "f1_admissible", "f1_sugar_only", "f2", "f3",
                 "f4", "alko_dryness", "alko_acidity")
DRYNESS = ("dry", "medium dry", "medium sweet", "sweet", "")
ACIDITY = ("acidic", "very acidic", "slightly acidic", "medium acidic", "")
BODY = ("light bodied", "medium bodied", "full bodied", "")
GRAPES = ("riesling", "chardonnay", "pinot noir", "syrah")


def _raw(sugars, types, prefix, offset=0) -> pd.DataFrame:
    n = len(sugars)
    return pd.DataFrame({
        "url": [f"{prefix}{i}" for i in range(n)],
        "title": [f"{prefix.title()}{i} Estate Wine {'Trocken' if i % 4 == 0 else ''}" for i in range(n)],
        "type": list(types), "sugar": [float(s) for s in sugars],
        "dryness": [DRYNESS[(i + offset) % 5] for i in range(n)],
        "acidity": [ACIDITY[(i + offset) % 5] for i in range(n)],
        "body": [BODY[(i + offset) % 4] for i in range(n)],
        "grapes": [np.array([GRAPES[(i + offset) % 4]]) for i in range(n)],
    })


DEV_SUGARS = [0, 2, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 18, 19, 20, 25, 40, 3, 9, 15, 30] + \
             [2, 5, 8, 11, 14, 20, 35, 3]
DEV_TYPES = ["white", "rose", "red"] * 8 + ["sparkling"] * 8
# Test rows sit in the report's sugar windows and on every type, with labels unlike dev's.
TEST_SUGARS = [9, 15, 8, 17, 3, 30, 10, 13, 50, 1]
TEST_TYPES = ["white", "rose", "white", "rose", "red", "white", "sparkling", "sparkling", "white", "rose"]


def _sentinel(lab: pd.DataFrame, test: pd.Series, keep=()) -> pd.DataFrame:
    """Overwrite every label and string column of the test rows, except `keep`, with the sentinel."""
    lab = lab.copy()
    for c in (c for c in LABEL_COLUMNS if c not in keep):
        lab[c] = lab[c].astype(object)
        lab.loc[test, c] = SENTINEL
    return lab


@pytest.fixture
def frames():
    raw = pd.concat([_raw(DEV_SUGARS, DEV_TYPES, "dev"), _raw(TEST_SUGARS, TEST_TYPES, "test", offset=2)],
                    ignore_index=True)
    test = raw["url"].str.startswith("test")
    return raw, test


@pytest.mark.parametrize("report", [m0.validation, m0.validation_v2])
def test_the_validation_reports_never_see_a_test_row(frames, report):
    raw, test = frames
    # Alko's band stays real on test rows, so a leak into the rows scored against it changes the fits.
    lab = _sentinel(wfc.labels(raw), test, keep=("alko_dryness",))
    full = report(lab, ~test)
    alone = report(lab[~test], pd.Series(True, index=lab.index[~test]))
    assert SENTINEL not in json.dumps(full, ensure_ascii=False)
    assert full == alone


def test_the_ladder_refuses_inputs_not_indexed_like_its_frame():
    frame = pd.DataFrame({"type": "white", "grape": None, "group": ["a", "b"], "f1": ["dry", "dry"],
                          "title": ["A", "B"]}, index=[3, 7])
    with pytest.raises(ValueError, match="visible_grape"):
        dev_ladder(frame, "f1", pd.Series([None] * 3, index=[3, 7, 9]), seed=1)
    with pytest.raises(ValueError, match="titles"):
        dev_ladder(frame, "f1", frame["grape"], seed=1, titles=pd.Series(["A", "B", "C"], index=[3, 7, 9]))


def test_v2_report_window_lists_white_and_rose_rows_at_8_to_10_and_13_to_20():
    sugars = [7, 8, 9, 10, 11, 12, 13, 17, 20, 21, 9, 15]
    types = ["white", "rose"] * 5 + ["red", "red"]
    lab = wfc.labels(_raw(sugars, types, "w"))
    out = m0.validation_v2(lab, pd.Series(True, index=lab.index))
    assert [r["sugar_gl"] for r in out["window_rows_white_rose"]] == [8, 9, 10, 13, 17, 20]


def test_v2_report_classes_kept_hold_only_kept_classes():
    lab = wfc.labels(_raw([2, 9, 9, 15, 30], ["white"] * 5, "k"))   # dryness: dry, medium dry, ms, sweet, blank
    out = m0.validation_v2(lab, pd.Series(True, index=lab.index))
    assert out["classes_kept"] == {"dry": 1, "medium dry": 1, "sweet+": 2} and out["n_excluded"] == 1
    assert "(excluded)" not in out["classes_kept_by_type"]


def test_competing_fit_searches_two_cuts_up_to_60_and_ta_on_a_0_05_grid():
    rows = pd.DataFrame({"sugar_gl": [0, 3, 7, 8, 12, 40, 50],
                         "alko_dryness": ["dry", "dry", "dry", "medium dry", "medium dry", "medium dry", "sweet"]})
    rows["f1_v1"] = rows["sugar_gl"].map(wfc.eu_still_band).map(wfc.F1_SCORED)
    out = m0._competing_fit(rows)
    assert out["best_two_cut_sugar_rule"] | {"rule": None} == {"fit": 7, "n_tied": 10, "first": [7, 40],
                                                                "last": [7, 49], "rule": None}
    assert out["best_single_ta_part_b"]["fit"] == 6 and out["best_single_ta_part_b"]["ta_gl_ranges"] == [[5.0, 5.95]]
    assert out["admissible_set_nearest_floor_3.5"] == 6 and out["strict_v1"] == 5 and out["n_with_alko_band"] == 7


def test_labels_carry_the_admissible_set_the_sugar_only_label_and_alko_acidity():
    raw = _raw([9, 9, 2, 2, 15], ["white"] * 5, "c")
    raw["dryness"] = ["", "medium dry", "dry", "sweet", ""]
    raw["acidity"] = ["acidic", "very acidic", "", "slightly acidic", "acidic"]
    lab = wfc.labels(raw)
    assert list(lab["f1_admissible"]) == ["dry|medium dry"] * 2 + ["dry"] * 2 + ["medium dry|sweet+"]
    assert list(lab["f1_basis"]) == ["excluded_unidentified", "alko", "sugar", "sugar_override",
                                     "excluded_unidentified"]
    assert lab["f1_sugar_only"].isna().tolist() == [True, True, False, False, True]   # alko basis is not sugar
    assert list(lab["f1_sugar_only"].dropna()) == ["dry", "dry"]
    assert lab["alko_acidity"].fillna("").tolist() == list(raw["acidity"])


# --- the baseline ladder ----------------------------------------------------------------

def _baselines_run(monkeypatch, tmp_path, raw, test, name):
    """m0.baselines() on a synthetic raw frame, with the split, mask and output path in tmp_path."""
    real_labels = wfc.labels
    monkeypatch.setattr(m0.wfc, "load", lambda: raw)
    monkeypatch.setattr(m0.wfc, "labels", lambda r: _sentinel(real_labels(r), test.reindex(r.index)))
    manifest = {"split_id": m0.SPLIT_ID, "sha256": "synthetic",
                "rows": {u: {"partition": "test" if t else "dev"} for u, t in zip(raw["url"], test)}}
    monkeypatch.setattr(m0, "load_split", lambda *a, **k: manifest)
    (tmp_path / "splits").mkdir(exist_ok=True)
    (tmp_path / "splits" / f"{m0.MASK_ID}.json").write_text(json.dumps(
        {"sha256": "synthetic", "rows": {u: {"grape": i % 2 == 0, "region": False}
                                         for i, u in enumerate(raw["url"])}}))
    monkeypatch.setattr(m0, "LAB_ROOT", tmp_path)
    monkeypatch.setattr(baselines, "N_BOOT", 20)
    out = tmp_path / f"{name}.json"
    m0.baselines(path=out)
    return out.read_text()


def test_baselines_never_see_a_test_row(monkeypatch, tmp_path, frames):
    raw, test = frames
    full = _baselines_run(monkeypatch, tmp_path, raw, test, "full")
    dev_raw = raw[~test].reset_index(drop=True)
    alone = _baselines_run(monkeypatch, tmp_path, dev_raw, test[~test].reset_index(drop=True), "alone")
    assert SENTINEL not in full
    assert full == alone


def _title_frame(titles, y, groups, grapes=None):
    n = len(titles)
    return pd.DataFrame({"type": "white", "grape": grapes if grapes is not None else [None] * n,
                         "group": groups, "f1": y, "title": titles})


def test_l_title_term_majorities_are_fitted_only_on_training_folds():
    # One producer writes "Kabinett" on three sweet+ wines. Held out together, no training fold has
    # seen the word, so the honest rung misses all three; fitting on the held-out fold would not.
    titles = [f"T{i} Riesling Trocken" for i in range(10)] + [f"H{i} Riesling Halbtrocken" for i in range(10)] + \
             [f"Kab{i} Riesling Kabinett" for i in range(3)]
    y = ["dry"] * 10 + ["medium dry"] * 10 + ["sweet+"] * 3
    groups = [f"g{i}" for i in range(20)] + ["kab"] * 3
    frame = _title_frame(titles, y, groups)
    out = dev_ladder(frame, "f1", pd.Series([None] * len(frame)), seed=1, titles=frame["title"])
    lt = next(v for v in out["variants"] if v["rung"] == "L-title")
    assert lt["balanced_accuracy"] == 0.667 and lt["n_title_hits"] == 20
    assert out["l_title"]["other_terms_used"] == {"kabinett": "sweet+"}   # the frozen rung, fitted on all dev


def test_l_title_falls_back_to_the_dev_best_variant():
    n = 40
    grapes = ["riesling" if i % 2 else "chardonnay" for i in range(n)]
    frame = _title_frame([f"W{i} Estate" for i in range(n)], ["medium dry" if i % 2 else "dry" for i in range(n)],
                         [f"g{i}" for i in range(n)], grapes)
    out = dev_ladder(frame, "f1", frame["grape"], seed=1, titles=frame["title"])
    lt = next(v for v in out["variants"] if v["rung"] == "L-title")
    assert lt["n_title_hits"] == 0 and lt["fallback"]["rung"] == "L1" and lt["balanced_accuracy"] == 1.0
    assert next(v for v in out["variants"] if v["rung"] == "L0")["balanced_accuracy"] < 1.0


# --- the real files ---------------------------------------------------------------------

def test_the_v2_report_on_disk_is_what_the_code_computes_on_dev():
    p = raw_path("sommbench_wfc", "wfc-test.parquet")
    if not p.exists():
        pytest.skip("raw sommbench_wfc not fetched (python -m flavorlab fetch)")
    assert sha256_of(p) == SOURCES["sommbench_wfc"].files[0].sha256
    lab = wfc.labels(pd.read_parquet(p))
    dev = pd.Series(partition_mask(load_split(m0.SPLIT_ID, sha256_of(p)), lab["url"], "dev"), index=lab.index)
    body = (json.dumps(m0.validation_v2(lab, dev), indent=2, ensure_ascii=False) + "\n").encode()
    assert hashlib.sha256(body).hexdigest() == sha256_of(m0.REPORT_V2)   # hashes only: nothing is printed
