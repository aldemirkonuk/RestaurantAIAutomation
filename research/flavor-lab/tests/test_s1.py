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
