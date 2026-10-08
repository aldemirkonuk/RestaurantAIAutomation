"""EXP-S1 (ADR 0263 ruling 30): the dev ladder reads dev rows only, and the rungs behave as documented."""

import numpy as np
import pandas as pd
import pytest

from flavorlab import s1
from flavorlab.sources import SOURCES, raw_path


def test_an_unseen_or_unknown_cell_falls_back_to_its_type():
    train = pd.DataFrame({"type": ["red", "red", "white"], "y": [1.0, 3.0, 5.0],
                          "grape": ["syrah", "merlot", "riesling"], "region": ["rhone", "bordeaux", "mosel"]})
    r = s1.Rungs(train, {"L1g": 1, "L1r": 1})
    rows = pd.DataFrame({"type": ["red", "red", "red", "rose"], "grape_seen": ["syrah", None, "nebbiolo", None],
                         "region_seen": [None, None, None, None]})
    p = r.predict(rows)
    assert p["L0t"].tolist() == [2.0, 2.0, 2.0, 3.0]  # rose is unseen in training: the overall mean
    assert p.loc[0, "L1g"] == pytest.approx((1.0 + 1 * 2.0) / 2) and p.loc[1, "L1g"] == 2.0 == p.loc[2, "L1g"]
    assert (p["L1gr"] == p["L1g"]).all()  # no region seen: the region effect is zero


@pytest.mark.skipif(not raw_path("sommbench_wfc", "wfc-test.parquet").exists(), reason="raw sommbench_wfc not fetched")
def test_dev_figures_do_not_move_when_every_test_label_is_scrambled(monkeypatch):
    real = s1.frame
    f, shas = real()
    rng = np.random.default_rng(0)
    scrambled = f.copy()
    scrambled.loc[~f["dev"], "y"] = rng.permutation(f.loc[~f["dev"], "y"].to_numpy()) + 9.0
    a = s1.dev(power_sims=2, write=False)
    monkeypatch.setattr(s1, "frame", lambda: (scrambled, shas))
    b = s1.dev(power_sims=2, write=False)
    assert a == b
    assert SOURCES["sommbench_wfc"].files[0].sha256 == "557811f53f9a9dccc6896381c00c7b803fa12f737da7d24ad7db9ce09fe2822c"


def test_the_frozen_alphas_are_the_ones_the_dev_report_chose():
    import json
    if not s1.DEV_REPORT.exists():
        pytest.skip("results/s1/dev_ladder.v1.json not built (python -m flavorlab s1-dev)")
    assert json.loads(s1.DEV_REPORT.read_text())["alpha_frozen"] == s1.ALPHA_FROZEN


def test_run_test_refuses_a_block_that_does_not_match_before_reading_any_test_row(tmp_path, monkeypatch):
    import json
    from flavorlab import m0
    block = {"prereg_id": "X", "target": s1.TARGET, "split_id": m0.SPLIT_ID, "split_sha256": "0" * 64,
             "partition": "test", "label_card": s1.LABEL_CARD, "inputs": "C-full", "primary_metric": "spearman",
             "baseline": "L0t", "contenders": ["L1g"],
             "decision": {"rule": "paired_cluster_bootstrap", "n_boot": 1000, "seed": 1, "alpha": 0.05,
                          "multiplicity": "holm", "margin": 0.0},
             "analysis_code": {"module": "flavorlab.s1", "function": "run_test"}}
    prereg = tmp_path / "p.md"
    prereg.write_text("```prereg\n" + json.dumps(block) + "\n```\n")
    monkeypatch.setattr(s1, "test_predictions", lambda *_: pytest.fail("a test row was read"))
    with pytest.raises(s1.S1RunError, match="inputs"):
        s1.run_test(prereg)


def _s1_prereg(tmp_path, **over):
    import json
    from flavorlab import m0
    block = {"prereg_id": "EXP-S1", "target": s1.TARGET, "split_id": m0.SPLIT_ID, "split_sha256": "0" * 64,
             "partition": "test", "label_card": s1.LABEL_CARD, "inputs": "C-menu", "primary_metric": "spearman",
             "baseline": "L0t", "contenders": ["L1g", "L1r"],
             "decision": {"rule": "paired_cluster_bootstrap", "n_boot": 1000, "seed": 1, "alpha": 0.05,
                          "multiplicity": "holm", "margin": 0.0},
             "analysis_code": {"module": "flavorlab.s1", "function": "run_test"}, **over}
    prereg = tmp_path / "p.md"
    prereg.write_text("```prereg\n" + json.dumps(block) + "\n```\n")
    return prereg


def test_run_test_stores_a_record_the_checker_re_verifies_and_never_rewrites_it(tmp_path, monkeypatch):
    from flavorlab.decide import verify_record
    rng = np.random.default_rng(0)
    y = rng.normal(size=120)
    frame = pd.DataFrame({"y_true": y, "cluster": np.repeat(np.arange(40), 3), "L0t": np.round(y + rng.normal(size=120), 1),
                          "L1g": y + rng.normal(size=120) / 3, "L1r": y / 7 + rng.normal(size=120) / 9,
                          "L1gr": y})
    monkeypatch.setattr(s1, "test_predictions", lambda *_: (frame, {"split_sha256": "0" * 64}))
    prereg, csv, dec = _s1_prereg(tmp_path), tmp_path / "p.csv", tmp_path / "dec"

    def fake_evaluate(**kw):  # attestation runs inside evaluate: nothing may be in the lab yet
        assert not csv.exists() and not dec.exists()
        return {"value": kw["metric"](kw["y_true"], kw["y_pred"])}
    monkeypatch.setattr(s1, "evaluate", fake_evaluate)
    out = s1.run_test(prereg, predictions_out=csv, decisions_dir=dec)
    assert list(pd.read_csv(csv).columns) == ["y_true", "cluster", "L0t", "L1g", "L1r"]  # L1gr was not declared
    assert verify_record(dec / "EXP-S1.json", prereg, csv) == [] and out["value"]["verdict"] in ("pass", "fail")
    with pytest.raises(s1.S1RunError, match="never rewritten"):
        s1.run_test(prereg, predictions_out=csv, decisions_dir=dec)


def test_a_refused_open_leaves_no_predictions_file_behind(tmp_path, monkeypatch):
    frame = pd.DataFrame({"y_true": [1.0, 2.0], "cluster": [1, 2], "L0t": [1.0, 2.0], "L1g": [1.0, 2.0], "L1r": [2.0, 1.0]})
    monkeypatch.setattr(s1, "test_predictions", lambda *_: (frame, {"split_sha256": "0" * 64}))

    def refuse(**_):
        raise RuntimeError("dirty tree")
    monkeypatch.setattr(s1, "evaluate", refuse)
    csv = tmp_path / "p.csv"
    with pytest.raises(RuntimeError):
        s1.run_test(_s1_prereg(tmp_path), predictions_out=csv, decisions_dir=tmp_path / "dec")
    assert not csv.exists()
