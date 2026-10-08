"""M0's evaluation contract: EU thresholds, the frozen split, the one-open log, and the origin guard."""

import hashlib
import inspect
import json
import shutil

import numpy as np
import pandas as pd
import pytest
from sklearn.metrics import accuracy_score

from flavorlab import m0, wfc
from flavorlab.baselines import (LEGAL_TITLE, PART_B_CELLS, PART_B_TERMS, TitleRung, _fold, dev_ladder,
                                 title_terms)
from flavorlab.evaluation import LabelOriginError, evaluate, guard_test_labels
from flavorlab.provenance import LAB_ROOT, DatasetCard, load_registry, save_registry, sha256_of
from flavorlab.sources import SOURCES, raw_path
from flavorlab.splits import SPLITS_DIR, SplitError, freeze, load_split, partition_mask
from flavorlab.testlog import REUSED, TestLogError, check_prereg, new_prereg, open_test
from flavorlab.wfc import F1_BASES, eu_sparkling_dosage, eu_still_admissible, eu_still_band, f1_v2, producer_key


# --- EU 2019/33 Annex III, as adopted -------------------------------------------------

@pytest.mark.parametrize("g,band", [(0, "dry"), (4, "dry"), (5, "medium dry"), (12, "medium dry"),
                                    (13, "medium sweet"), (45, "medium sweet"), (46, "sweet"), (265, "sweet")])
def test_still_band_uses_the_strict_part_b_limits(g, band):
    assert eu_still_band(g) == band


@pytest.mark.parametrize("g,cls", [(0, "brut_or_drier"), (11, "brut_or_drier"), (11.9, "brut_or_drier"),
                                   (12, "sweeter"), (50, "sweeter")])
def test_sparkling_dosage_cuts_at_brut(g, cls):
    assert eu_sparkling_dosage(g) == cls


# --- F1 v2: Part B term, set-identified (docs/evidence/design/F1-LABEL-DECISION.md) --------

def _literal_admissible(x: float, floor: float, rounding: str) -> frozenset:
    """Brute force of Part B: every true sugar the stated x allows x every total acidity >= floor."""
    xs = round(x * 100)
    if xs % 100:
        sugar = np.array([xs])
    elif rounding == "nearest":
        sugar = np.arange(max(0, xs - 50), xs + 50)  # [x - .5, x + .5); the closed end cannot matter
    else:
        sugar = np.arange(xs, xs + 100)  # [x, x + 1)
    ta = np.arange(round(floor * 100), 6001, 5)[None, :]  # floor..60 g/l in 0.05 steps, hundredths
    s = sugar[:, None]
    dry = (s <= 400) | ((s <= 900) & (ta >= s - 200))
    md = ~dry & ((s <= 1200) | ((s <= 1800) & (ta >= s - 1000)))
    return frozenset(c for c, hit in (("dry", dry), ("medium dry", md), ("sweet+", ~dry & ~md)) if hit.any())


GRID = [float(g) for g in range(61)] + [0.4, 4.5, 5.5, 5.75, 9.25, 12.5, 13.5, 13.75, 18.5]


@pytest.mark.parametrize("rounding", ["nearest", "truncate"])
@pytest.mark.parametrize("floor", [3.5, 0.0])
def test_admissible_set_matches_the_literal_part_b_rule(floor, rounding):
    bad = [x for x in GRID if eu_still_admissible(x, floor, rounding) != _literal_admissible(x, floor, rounding)]
    assert bad == []


def test_the_default_admissible_set_is_nearest_rounding_at_the_3_5_floor():
    assert wfc.TA_FLOOR_GL == 3.5
    assert [x for x in GRID if eu_still_admissible(x) != _literal_admissible(x, 3.5, "nearest")] == []
    D, MD, S = "dry", "medium dry", "sweet+"
    table = {0: {D}, 5: {D}, 6: {D, MD}, 9: {D, MD}, 10: {MD}, 13: {MD}, 14: {MD, S}, 18: {MD, S}, 19: {S}, 60: {S}}
    assert {x: set(eu_still_admissible(x)) for x in table} == table


@pytest.mark.parametrize("x,alko,want", [
    (5, None, ("dry", "sugar")),
    (5, "medium dry", ("dry", "sugar_override")),
    (10, "dry", ("medium dry", "sugar_override")),     # a singleton beats Alko
    (9, "medium dry", ("medium dry", "alko")),          # a two-class window takes Alko's band
    (9, "dry", ("dry", "alko")),
    (9, None, (None, "excluded_unidentified")),
    (9, pd.NA, (None, "excluded_unidentified")),
    (9, "sweet", (None, "excluded_alko_outside")),
    (16, "medium sweet", ("sweet+", "alko")),
    (19, "medium dry", ("sweet+", "sugar_override")),
])
def test_f1_v2_label_and_basis(x, alko, want):
    assert f1_v2(x, alko) == want
    assert want[1] in F1_BASES


# --- the real WFC files: v1 bytes and the frozen split must not move -----------------

V1_FILE_SHA = "5d0e2322fe399db1de136cd3f701fcf9d499abbf109d278897c8eafe02a5fe63"
V1_REPORT_SHA = "8c072519e7edb08a9be41c49d1de67929303e53076d11693e4d51264e3487c5f"
SPLIT_SHA = "d381532e03136e68a8b2e7a372985b5442e065fb1d61399f48c01bcff75063f9"


@pytest.fixture(scope="module")
def wfc_real():
    """Labels for every WFC row. Tests below assert hashes and booleans only, never a test-row value."""
    p = raw_path("sommbench_wfc", "wfc-test.parquet")
    if not p.exists():
        pytest.skip("raw sommbench_wfc not fetched (python -m flavorlab fetch)")
    assert sha256_of(p) == SOURCES["sommbench_wfc"].files[0].sha256
    return wfc.labels(pd.read_parquet(p))


def test_v1_label_file_and_report_bytes_are_unchanged(wfc_real, tmp_path):
    out = tmp_path / "v1.csv"
    m0.label_files(wfc_real)["wfc_eu_band_still_v1"][0].to_csv(out, index=False)
    assert sha256_of(out) == V1_FILE_SHA == load_registry()["wfc_eu_band_still_v1"].sha256
    manifest = load_split(m0.SPLIT_ID, SOURCES["sommbench_wfc"].files[0].sha256)
    dev = pd.Series(partition_mask(manifest, wfc_real["url"], "dev"), index=wfc_real.index)
    body = (json.dumps(m0.validation(wfc_real, dev), indent=2) + "\n").encode()
    assert hashlib.sha256(body).hexdigest() == V1_REPORT_SHA


def test_the_stratum_redraws_the_frozen_split(wfc_real, tmp_path):
    shutil.copy(SPLITS_DIR / f"{m0.SPLIT_ID}.json", tmp_path)
    frozen = json.loads((tmp_path / f"{m0.SPLIT_ID}.json").read_text())
    assert frozen["sha256"] == SPLIT_SHA
    m = freeze(m0.SPLIT_ID, wfc_real["url"], wfc_real["group"], wfc_real["stratum"], seed=m0.SEED,
               source_sha256=SOURCES["sommbench_wfc"].files[0].sha256, method=frozen["method"], splits_dir=tmp_path)
    assert m["sha256"] == SPLIT_SHA


def test_v2_label_file_lists_every_v1_row_and_blanks_only_exclusions(wfc_real):
    files = m0.label_files(wfc_real)
    v1, v2 = files["wfc_eu_band_still_v1"][0], files[m0.F1_V2_CARD][0]
    same_rows = list(v2["url"]) == list(v1["url"])
    cols = list(v2.columns) == ["url", "sugar_gl", "f1_admissible", "f1_basis", "f1"]
    bases_known = bool(v2["f1_basis"].isin(F1_BASES).all())
    blank_iff_excluded = bool((v2["f1"].isna() == v2["f1_basis"].str.startswith("excluded")).all())
    # Booleans only: a failure here must not print a count or a value from test rows.
    assert same_rows and cols and bases_known and blank_iff_excluded, "v2 file shape broken"
    assert files[m0.F1_V2_CARD][3] == m0.REPORT_V2 and files["wfc_eu_band_still_v1"][3] == m0.REPORT


def test_baselines_default_to_v2_and_never_rewrite_the_v1_file(monkeypatch, tmp_path):
    sig = inspect.signature(m0.baselines)
    assert sig.parameters["fields"].default == ("f1", "f2", "f3", "f4")
    assert sig.parameters["path"].default == m0.BASELINES_V2
    # Point the frozen path at a scratch file and make the run itself impossible, so a missing guard
    # fails here instead of computing and writing anything.
    monkeypatch.setattr(m0, "BASELINES", tmp_path / "baselines_dev.v1.json")
    monkeypatch.setattr(m0.wfc, "load", lambda: (_ for _ in ()).throw(AssertionError("guard missing: baselines ran")))
    with pytest.raises(ValueError, match="frozen"):
        m0.baselines(path=m0.BASELINES)
    assert not (tmp_path / "baselines_dev.v1.json").exists()


# --- L-title ----------------------------------------------------------------------------

@pytest.mark.parametrize("title,cls", [
    ("Weingut Winter Riesling Trocken 2024", "dry"), ("Riesling Halbtrocken", "medium dry"),
    ("Dornfelder Lieblich", "sweet+"), ("Rotwein Süß", "sweet+"), ("Vouvray Demi-Sec", "medium dry"),
    ("El Tiempo Semiseco", "medium dry"), ("Moscato Dolce", "sweet+"), ("Medium Dry White", "medium dry"),
    ("Riesling Spätlese Trocken", "dry"), ("Trockenbeerenauslese 2015", None), ("Bordeaux Rouge", None),
    ("Dolcetto d'Alba", None), ("Riesling Off Dry 2022", None), ("Mosel Riesling Semi Dry", None),
    ("Cava Semi Seco", "medium dry"), ("Cava Semi-Seco", "medium dry"), ("Cava Seco", "dry"),
])
def test_part_b_terms_map_to_their_legal_meaning(title, cls):
    assert title_terms(title)[0] == cls


def test_other_terms_need_three_training_rows_and_a_legal_term_wins():
    titles = ["A Kabinett", "B Kabinett", "C Kabinett", "D Auslese", "E Auslese", "F Riesling"]
    y = ["medium dry", "medium dry", "dry", "sweet+", "sweet+", "dry"]
    r = TitleRung(titles, y)
    assert r.other == {"kabinett": "medium dry"}                     # Auslese has 2 rows: unused
    assert r.predict(["X Kabinett", "X Auslese", "X Kabinett Trocken", "X Riesling"]) == \
        ["medium dry", None, "dry", None]
    assert TitleRung(["A Trocken"] * 3, ["sweet+"] * 3).predict(["B Trocken"]) == ["dry"]  # law, not majority


# The four Part B cells as printed at legislation.gov.uk/eur/2019/33/annex/III/adopted, read
# 2026-10-03. Changing a cell means re-reading the page, never memory.
PART_B_CELLS_SHA = "770762de561a9bd7559db9cc5f9a5af62b9cfcc4557706b713dafdd1b4906894"


def test_part_b_cells_are_the_printed_ones_and_nothing_else():
    body = json.dumps(PART_B_CELLS, ensure_ascii=False, sort_keys=True).encode()
    assert hashlib.sha256(body).hexdigest() == PART_B_CELLS_SHA
    assert {b: len(t) for b, t in PART_B_TERMS.items()} == {"dry": 20, "medium dry": 22, "medium sweet": 22,
                                                             "sweet": 22}
    # terms of an earlier draft that the page does not print
    gone = ("xott", "medju xott", "medju ħelu", "torr", "torrt", "suess", "asciutto")
    assert not {_fold(t) for t in gone} & set(LEGAL_TITLE)
    assert LEGAL_TITLE["asciuttto"] == "dry"                       # the page's spelling, kept as printed
    assert LEGAL_TITLE["semi seco"] == LEGAL_TITLE["semiseco"] == "medium dry"   # the one declared spelling


@pytest.mark.parametrize("title,other", [("Riesling Off Dry 2022", "off dry"), ("Mosel Riesling Semi Dry", "semi dry"),
                                         ("Kremstal Semi Sweet", "semi sweet")])
def test_a_phrase_is_read_whole_and_never_as_the_legal_term_inside_it(title, other):
    assert title_terms(title) == (None, [other])
    three, two = [f"A{i} {title}" for i in range(3)], [f"A{i} {title}" for i in range(2)]
    assert TitleRung(three, ["medium dry"] * 3).predict([f"X {title}"]) == ["medium dry"]   # dev majority
    assert TitleRung(two, ["medium dry"] * 2).predict([f"X {title}"]) == [None]           # under 3 rows: unused


def test_cava_semi_seco_is_medium_dry_by_law():
    assert title_terms("Freixenet Cava Semi Seco") == ("medium dry", [])
    assert TitleRung(["A Cava Semi Seco"] * 3, ["dry"] * 3).predict(["B Cava Semi Seco"]) == ["medium dry"]


def test_l_title_joins_the_ladder_and_falls_back_where_no_term_fires():
    n = 60
    titles = pd.Series([f"W{i} Riesling " + ("Halbtrocken" if i % 3 == 0 else "Trocken" if i % 3 == 1 else "")
                        for i in range(n)])
    y = ["medium dry" if i % 3 == 0 else "dry" for i in range(n)]
    frame = pd.DataFrame({"type": "white", "grape": None, "group": [f"g{i}" for i in range(n)], "f1": y,
                          "title": titles})
    seen = pd.Series([None] * n)
    out = dev_ladder(frame, "f1", seen, seed=1, titles=titles)
    lt = next(v for v in out["variants"] if v["rung"] == "L-title")
    assert lt["n_title_hits"] == 40 and lt["balanced_accuracy"] == 1.0
    assert out["best"]["rung"] == "L-title" and lt["fallback"]["rung"] == "L0"
    assert all(v["balanced_accuracy"] < 1.0 for v in out["variants"] if v["rung"] != "L-title")
    assert "L-title" not in {v["rung"] for v in dev_ladder(frame, "f1", seen, seed=1)["variants"]}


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


def valid_block(target="F1", split_id="s", sha=SHA, **over) -> dict:
    block = {"prereg_id": f"PR-{target}", "target": target, "split_id": split_id, "split_sha256": sha,
             "partition": "test", "label_card": "band", "inputs": "C-menu", "primary_metric": "spearman",
             "baseline": "L0t", "contenders": ["L1"],
             "decision": {"rule": "paired_cluster_bootstrap", "n_boot": 1000, "seed": 7, "alpha": 0.05,
                          "multiplicity": "holm", "margin": 0.0},
             "analysis_code": {"module": "flavorlab.toy", "function": "run"}}
    block.update(over)
    return block


def _prereg(tmp_path, fill=True, target="F1", block=None):
    p = new_prereg(f"PR-{target}", "toy", prereg_dir=tmp_path)
    if fill:
        prose, _, _ = p.read_text().partition("```prereg")
        block = valid_block(target) if block is None else block
        p.write_text(prose.replace("<fill>", "done") + f"split sha256 {SHA}\n\n```prereg\n"
                     + json.dumps(block, indent=1) + "\n```\n")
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
    p2 = _prereg(tmp_path, target="F2")
    assert open_test("F2", "s", SHA, p2, log_path=log, committed_at=lambda _: "c0ffee")["flag"] is None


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
