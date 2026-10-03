"""M0's evaluation contract: EU thresholds, the frozen split, the one-open log, and the origin guard."""

import json

import pandas as pd
import pytest
from sklearn.metrics import accuracy_score

from flavorlab.evaluation import LabelOriginError, evaluate, guard_test_labels
from flavorlab.provenance import DatasetCard, load_registry, save_registry
from flavorlab.splits import SplitError, freeze, load_split
from flavorlab.testlog import REUSED, TestLogError, check_prereg, new_prereg, open_test
from flavorlab.wfc import eu_sparkling_dosage, eu_still_band, producer_key


# --- EU 2019/33 Annex III, as adopted -------------------------------------------------

@pytest.mark.parametrize("g,band", [(0, "dry"), (4, "dry"), (5, "medium dry"), (12, "medium dry"),
                                    (13, "medium sweet"), (45, "medium sweet"), (46, "sweet"), (265, "sweet")])
def test_still_band_uses_the_strict_part_b_limits(g, band):
    assert eu_still_band(g) == band


@pytest.mark.parametrize("g,cls", [(0, "brut_or_drier"), (11, "brut_or_drier"), (11.9, "brut_or_drier"),
                                   (12, "sweeter"), (50, "sweeter")])
def test_sparkling_dosage_cuts_at_brut(g, cls):
    assert eu_sparkling_dosage(g) == cls


def test_producer_key_strips_vintage_and_accents():
    assert producer_key("Château Lafon-Rochet 2018") == "chateau lafon"
    assert producer_key("Palmer & Co Brut Réserve") == "palmer co"


# --- frozen split ------------------------------------------------------------------------

def _rows(n=300):
    ids = pd.Series([f"u{i}" for i in range(n)])
    groups = pd.Series([f"g{i // 3}" for i in range(n)])
    strata = pd.Series(["a" if i % 4 else "b" for i in range(n)])
    return ids, groups, strata


def test_split_keeps_groups_whole_and_is_about_30_70(tmp_path):
    ids, groups, strata = _rows()
    m = freeze("s", ids, groups, strata, seed=1, source_sha256="x", method="t", splits_dir=tmp_path)
    by_group = {}
    for i, g in zip(ids, groups):
        by_group.setdefault(g, set()).add(m["rows"][i]["partition"])
    assert all(len(v) == 1 for v in by_group.values())
    assert 0.25 < m["counts"]["dev"] / len(ids) < 0.35


def test_refreeze_reproduces_and_an_edit_is_caught(tmp_path):
    ids, groups, strata = _rows()
    a = freeze("s", ids, groups, strata, seed=1, source_sha256="x", method="t", splits_dir=tmp_path)
    assert freeze("s", ids, groups, strata, seed=1, source_sha256="x", method="t", splits_dir=tmp_path)["sha256"] == a["sha256"]
    with pytest.raises(SplitError, match="does not reproduce"):
        freeze("s", ids, groups, strata, seed=2, source_sha256="x", method="t", splits_dir=tmp_path)
    with pytest.raises(SplitError, match="drawn from source"):
        load_split("s", "y", tmp_path)
    p = tmp_path / "s.json"
    m = json.loads(p.read_text())
    m["rows"]["u0"]["partition"] = "dev" if m["rows"]["u0"]["partition"] == "test" else "test"
    p.write_text(json.dumps(m))
    with pytest.raises(SplitError, match="edited"):
        load_split("s", "x", tmp_path)


# --- pre-registration and the one-open log -----------------------------------------------

SHA = "ab" * 32


def _prereg(tmp_path, fill=True):
    p = new_prereg("PR-T", "toy", prereg_dir=tmp_path)
    if fill:
        p.write_text(p.read_text().replace("<fill>", "done") + f"\nsplit sha256 {SHA}\n")
    return p


def test_a_skeleton_prereg_cannot_open_a_test(tmp_path):
    p = _prereg(tmp_path, fill=False)
    probs = check_prereg(p.read_text(), SHA)
    assert any("Decision number" in x for x in probs) and any("split sha256" in x for x in probs)
    with pytest.raises(TestLogError, match="not filled"):
        open_test("F1", "s", SHA, p, log_path=tmp_path / "log.jsonl", committed_at=lambda _: "c0ffee")


def test_an_uncommitted_prereg_cannot_open_a_test(tmp_path):
    with pytest.raises(TestLogError, match="not committed"):
        open_test("F1", "s", SHA, _prereg(tmp_path), log_path=tmp_path / "log.jsonl", committed_at=lambda _: None)


def test_test_opens_once_then_only_as_adaptive(tmp_path):
    p, log = _prereg(tmp_path), tmp_path / "log.jsonl"
    first = open_test("F1", "s", SHA, p, log_path=log, committed_at=lambda _: "c0ffee")
    assert first["flag"] is None and first["prereg_commit"] == "c0ffee"
    with pytest.raises(TestLogError, match="was opened"):
        open_test("F1", "s", SHA, p, log_path=log, committed_at=lambda _: "c0ffee")
    assert open_test("F1", "s", SHA, p, adaptive=True, log_path=log, committed_at=lambda _: "c0ffee")["flag"] == REUSED
    assert open_test("F2", "s", SHA, p, log_path=log, committed_at=lambda _: "c0ffee")["flag"] is None


# --- the origin guard --------------------------------------------------------------------

def _card(cid, origin, generator, parents=(), validation=None):
    return DatasetCard(dataset_id=cid, title=cid, origin=origin, generator=generator, source="t", licence="t",
                       licence_class="internal", version="1", seed=1 if generator == "simulator" else None,
                       parents=list(parents), validation=validation)


@pytest.fixture
def lab(tmp_path):
    (tmp_path / "data").mkdir()
    (tmp_path / "report.json").write_text("{}")
    reg = tmp_path / "data" / "REGISTRY.json"
    save_registry({c.dataset_id: c for c in [
        _card("alko", "real", "published_table"),
        _card("band", "derived", "transformation", ["alko"], validation="report.json"),
        _card("band_unchecked", "derived", "transformation", ["alko"]),
        _card("band_missing_report", "derived", "transformation", ["alko"], validation="nope.json"),
        _card("sim", "synthetic", "simulator"),
        _card("llm_guess", "synthetic", "llm"),
    ]}, reg)
    return tmp_path, reg


def _eval(lab_, label, **kw):
    root, reg = lab_
    kw.setdefault("target", "F1")
    kw.setdefault("partition", "dev")
    return evaluate(label_card=label, feature_cards=kw.pop("features", []), y_true=[1, 0, 1], y_pred=[1, 0, 0],
                    metric=accuracy_score, split_id="s", split_sha256=SHA, registry=reg, root=root,
                    results_dir=root / "results", log_path=root / "log.jsonl", **kw)


def test_evaluate_refuses_a_planted_synthetic_test_set(lab):
    for planted in ("sim", "llm_guess"):
        with pytest.raises(LabelOriginError, match="never test truth"):
            _eval(lab, planted)
    assert not (lab[0] / "results" / "runs.jsonl").exists()


def test_evaluate_refuses_a_derived_label_without_its_report(lab):
    for card in ("band_unchecked", "band_missing_report"):
        with pytest.raises(LabelOriginError, match="no validation report"):
            _eval(lab, card)


def test_evaluate_refuses_an_uncarded_label_set(lab):
    with pytest.raises(LabelOriginError, match="no dataset card"):
        _eval(lab, "mystery")


def test_laundering_through_a_derived_child_is_still_refused(lab):
    root, reg = lab
    cards = load_registry(reg)
    # A card that lies about its origin: check_registry flags it, and the guard refuses it on its own.
    cards["laundered"] = _card("laundered", "derived", "transformation", ["llm_guess"], validation="report.json")
    with pytest.raises(LabelOriginError, match="llm_guess"):
        guard_test_labels("laundered", cards, root=root)


def test_real_and_validated_labels_score_and_llm_features_are_declared(lab):
    rec = _eval(lab, "band", features=["llm_guess", "alko"])
    assert rec["value"] == pytest.approx(2 / 3) and rec["llm_assisted"] and rec["llm_features"] == ["llm_guess"]
    assert (lab[0] / "results" / "runs.jsonl").exists()


def test_instrument_flag_admits_synthetic_only_for_instrument_targets(lab):
    with pytest.raises(LabelOriginError, match="instrument_test is for"):
        _eval(lab, "sim", instrument_test=True, target="F1")
    rec = _eval(lab, "sim", instrument_test=True, target="I-1")
    assert rec["instrument_test"] and (lab[0] / "results" / "instrument_runs.jsonl").exists()
    assert not (lab[0] / "results" / "runs.jsonl").exists()


def test_a_simulator_feature_is_synthetic_but_not_llm_assisted(lab):
    rec = _eval(lab, "sim", features=["sim", "alko"], instrument_test=True, target="I-1")
    assert not rec["llm_assisted"] and rec["llm_features"] == [] and rec["synthetic_features"] == ["sim"]
    rec = _eval(lab, "band", features=["llm_guess"])
    assert rec["llm_assisted"] and rec["synthetic_features"] == ["llm_guess"] and rec["at"]


def test_a_test_partition_needs_a_prereg_and_a_refusal_consumes_nothing(lab):
    root, _ = lab
    with pytest.raises(LabelOriginError, match="pre-registration"):
        _eval(lab, "band", partition="test")
    with pytest.raises(LabelOriginError):
        _eval(lab, "sim", partition="test", prereg=root / "x.md")
    assert not (root / "log.jsonl").exists()
