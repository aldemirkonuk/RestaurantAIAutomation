import json, tempfile
from pathlib import Path
import numpy as np, pytest
from likinglab import floor, stamp, open_once


def _score(Y, reps, seed):
    return float(Y.mean()), floor.pair_set_hash([(i, j) for i in range(Y.shape[0]) for j in range(Y.shape[1])])


def test_equal_repeats_recorded():
    Y = np.arange(12.0).reshape(3, 4)
    r = floor.run_with_floor(_score, Y, lambda y, g: g.permutation(y.ravel()).reshape(y.shape), n_shuffles=5, reps=3)
    assert r["floor"]["repeats_per_shuffle"] == r["result"]["repeats"] == 3


def test_unequal_repeats_refused():
    with pytest.raises(ValueError):
        floor.assert_equal_repeats({"repeats": 4, "pair_set": "a"}, {"repeats_per_shuffle": 1, "pair_set": "a"})


def test_stamp_goes_stale():
    d = Path(tempfile.mkdtemp()); code = d / "c.py"; code.write_text("a=1"); out = d / "r.json"
    stamp.stamp(out, {"x": 1}, [code], seed=1)
    assert stamp.stale(out) == []
    code.write_text("a=2")
    assert stamp.stale(out) == [str(code)]


def test_open_once(tmp_path):
    log = tmp_path / "o.jsonl"
    open_once.open_once("t1", "primary", log)
    with pytest.raises(PermissionError):
        open_once.open_once("t1", "primary", log)
    with pytest.raises(PermissionError):
        open_once.open_once("t1", "other", log)
    open_once.open_once("t1", "other", log, allow_reuse=True)


def test_floor_multi_equal_repeats():
    Y = np.arange(24.0).reshape(6, 4)
    sc = lambda y, r, s: ({"a": float(y.mean()), "b": float(y.std())}, "p")
    r = floor.run_with_floor_multi(sc, Y, lambda y, g: g.permutation(y.ravel()).reshape(y.shape), n_shuffles=4, reps=5)
    assert all(f["repeats_per_shuffle"] == r["result"]["repeats"] == 5 for f in r["floors"].values())


def test_null_gain_floor_uses_result_repeats():
    from likinglab import core as C, protocols as P
    ds = C.load("bread")
    g = P.null_gain(ds, "cf", 2, n_perm=3, reps=2)
    assert g["_floor"] and g["repeats_per_shuffle"] == g["result"]["repeats"] == 2


def test_check_findings_walks_nested_floors():
    from likinglab import check_findings as K
    ok = {"x": {"result": {"repeats": 3, "pair_set": "p"}, "blocks": {"b": {"_floor": True, "repeats_per_shuffle": 3, "pair_set": "p"}}}}
    assert K._floor_problems(ok, None) == []
    bad = {"x": {"result": {"repeats": 3, "pair_set": "p"}, "blocks": {"b": {"_floor": True, "repeats_per_shuffle": 1, "pair_set": "p"}}}}
    assert K._floor_problems(bad, None)
    assert K._floor_problems({"b": {"_floor": True}}, None)
