import json
import re
import shutil
import subprocess
from pathlib import Path

import pandas as pd
import pytest

import flavorlab.adapters.wine_library as wl
from flavorlab.__main__ import CORPUS, VECTOR_CARD, _git_head, adapt_wine_corpus, check_vector_matches_card
from flavorlab.adapters.wine_library import ALCOHOL_LEVEL, TANNIN, is_wine, to_flavor_vector
from flavorlab.lexicon import families_of, score_aromas
from flavorlab.provenance import DatasetCard, check_registry, load_registry, save_registry
from flavorlab.space import (AROMA_FAMILIES, SCALAR_DIMS, SCHEMA_VERSION, FlavorVector, alcohol_warmth_from_abv,
                             record_keys)

NOT_ASSESSED = ("bitterness", "fat", "salt", "umami", "pungency")
ASSESSABLE = tuple(d for d in SCALAR_DIMS if d not in NOT_ASSESSED)
LAB = Path(__file__).resolve().parent.parent

PRIORAT = {  # enriched.json record 64 (AVEC West Loop menu), abridged
    "extracted": {"name": "Celler Cesca Vicent", "producer": "Celler Cesca Vicent", "category": "red",
                  "vintage": "2020"},
    "enrichment": {"knowledge": "inferred", "primary_type": "red", "body": "full", "sweetness": "dry",
                   "acidity": "medium", "tannins": "medium-high", "alcohol_pct": 14.5,
                   "primary_aromas": ["dark cherry", "blackberry", "slate"], "secondary_aromas": ["licorice"],
                   "tertiary_aromas": [], "flavor_intensity": "pronounced", "flavor_profile": ["dark fruit"]},
}


def _copy(rec):
    return json.loads(json.dumps(rec))


def test_basis_roundtrip():  # N1
    v = to_flavor_vector(PRIORAT, "t:1", "ds")
    assert set(v.values) == set(SCALAR_DIMS) and set(v.aromas) == set(AROMA_FAMILIES)
    rec = json.loads(json.dumps(v.to_record()))
    assert rec["schema_version"] == SCHEMA_VERSION == "1.1.0"
    assert all(isinstance(rec[f"{d}_basis"], str) for d in SCALAR_DIMS)
    assert FlavorVector.from_record(rec) == v


def test_record_shape():  # N1
    rec = to_flavor_vector(PRIORAT, "t:1", "ds").to_record()
    assert list(rec) == list(record_keys()) and len(rec) == 50
    assert len(set(record_keys())) == 50


def test_priorat_values():
    v = to_flavor_vector(PRIORAT, "t:1", "ds")
    assert v.values["body"] == 0.9 and v.values["acidity"] == 0.5 and v.values["astringency"] == 0.7
    assert v.values["sweetness"] == 0.05 and v.values["intensity"] == 0.85
    assert v.basis["body"] == "val:wine.body_ordinal@1" and v.conf["body"] == 0.3
    for d in NOT_ASSESSED:
        assert v.values[d] is None and v.conf[d] == 0.0 and v.basis[d] == "unknown:not_assessed"
    assert v.values["alcohol_warmth"] == 0.145 and v.extras["abv"] == 14.5
    assert v.aromas["fruit_black"] == 1.0
    assert v.aromas["fruit_red"] == 0.0  # "dark cherry" must not leak into red fruit
    assert v.provenance["origin"] == "synthetic" and v.provenance["generator"] == "llm"


def test_unknown_wine_is_empty():  # 4'
    rec = _copy(PRIORAT)
    rec["enrichment"]["knowledge"] = "unknown"
    v = to_flavor_vector(rec, "t:2", "ds")
    for d in SCALAR_DIMS:
        assert v.values[d] is None and v.conf[d] == 0.0, d
    assert {d for d in SCALAR_DIMS if v.basis[d] == "unknown:generator_unknown"} == set(ASSESSABLE)
    assert {d for d in SCALAR_DIMS if v.basis[d] == "unknown:not_assessed"} == set(NOT_ASSESSED)
    assert v.extras["abv"] is None and v.extras["tannin_claim"] is None
    assert v.aroma_conf == 0.0 and max(v.aromas.values()) == 0.0


def _valid_record():
    return to_flavor_vector(PRIORAT, "t:1", "ds").to_record()


@pytest.mark.parametrize("edit,match", [
    ({"umami_conf": 0.5}, "ruling 7"),                                       # None with conf > 0
    ({"fat": 0.0, "fat_conf": 0.0}, "unknown cell holds no value"),          # a value under unknown:
    ({"fat": 0.0, "fat_conf": 0.9, "fat_basis": "unknown:not_assessed"}, "unknown cell holds no value"),
    ({"body_conf": 0.0}, "valued cell needs"),                               # val: with conf 0
    ({"umami_basis": "unknown:masked_holdout"}, "is not val"),               # reason outside the enum
    ({"umami_basis": "unknown:no_assay"}, "is not val"),
    ({"fat": 0.0, "fat_conf": 0.9, "fat_basis": "rule:fat.table_wine@1"}, "reserved"),
    ({"umami_basis": "censored:below_lod"}, "reserved"),
    ({"alcohol_warmth_basis": "derived:ethanol_warmth-from:abv"}, "is not val"),   # an origin token
    ({"alcohol_warmth_basis": "synthetic:llm"}, "is not val"),
    ({"body_basis": "val:wine.body_ordinal@0"}, "is not val"),               # method versions start at 1
    ({"body_basis": "val:Wine.Body@1"}, "is not val"),
    ({"body_basis": "val:wine.body_ordinal@1\n"}, "is not val"),          # fullmatch, not match + $
    ({"umami_basis": "unknown:not_assessed\n"}, "is not val"),
])
def test_basis_invariants(edit, match):  # 1
    rec = _valid_record()
    rec.update(edit)
    with pytest.raises(ValueError, match=match):
        FlavorVector.from_record(rec)


def test_a_missing_basis_is_refused_by_the_constructor_too():  # 1
    v = to_flavor_vector(PRIORAT, "t:1", "ds")
    basis = dict(v.basis)
    del basis["fat"]
    with pytest.raises(ValueError, match="missing \\['fat'\\]"):
        FlavorVector(v.item_id, v.item_kind, v.values, v.conf, basis, v.aromas, v.aroma_conf, v.provenance)


@pytest.mark.parametrize("edit,match", [
    ({"schema_version": None}, "schema_version None"),
    ({"schema_version": "1.0.0"}, "'1.0.0', not 1.1.0; read it at commit bf111eab2"),
    ({"schema_version": "9.9.9"}, "'9.9.9', not 1.1.0$"),
    ({"acidity_basis": None}, "has no \\['acidity_basis'\\]"),
])
def test_from_record_refuses(edit, match):  # 13
    rec = _valid_record()
    for k, val in edit.items():
        if val is None:
            rec.pop(k)
        else:
            rec[k] = val
    with pytest.raises(ValueError, match=match):
        FlavorVector.from_record(rec)


def test_bitterness_independent_of_tannin():  # 6
    for claim in ("none", "low", "medium", "high"):
        rec = _copy(PRIORAT)
        rec["enrichment"]["tannins"] = claim
        v = to_flavor_vector(rec, "t:6", "ds")
        assert v.values["astringency"] == TANNIN[claim]
        assert v.values["bitterness"] is None and v.basis["bitterness"] == "unknown:not_assessed"


def test_astringency_from_tannin_claim():  # 7'
    rec = _copy(PRIORAT)
    rec["enrichment"].update(primary_type="white", tannins="none")
    v = to_flavor_vector(rec, "t:7", "ds")
    assert v.values["astringency"] == 0.0 and v.conf["astringency"] == 0.3
    assert v.basis["astringency"] == "val:wine.tannin_ordinal@1" and v.extras["tannin_claim"] == "none"
    ladder = [TANNIN[k] for k in ("none", "low", "medium-low", "medium", "medium-high", "high")]
    assert ladder == sorted(set(ladder)), "non-synonym levels must map to distinct, increasing values"


def test_alcohol_warmth_from_abv():  # 28'
    assert alcohol_warmth_from_abv(0) == 0.0 and alcohol_warmth_from_abv(13.5) == 0.135
    assert alcohol_warmth_from_abv(100) == 1.0 and alcohol_warmth_from_abv("12.5") == 0.125
    for bad in (None, "x", -1, 101, float("nan"), True, False):
        assert alcohol_warmth_from_abv(bad) is None, bad
    grid = [alcohol_warmth_from_abv(a / 2) for a in range(0, 201)]
    assert all(b > a for a, b in zip(grid, grid[1:]))


def test_adapter_uses_the_shared_transform_and_its_confidences(monkeypatch):  # 28'
    v = to_flavor_vector(PRIORAT, "t:28", "ds")  # inferred: base 0.3
    assert v.basis["alcohol_warmth"] == "val:abv_vfrac@1" and v.conf["alcohol_warmth"] == 0.18
    rec = _copy(PRIORAT)
    del rec["enrichment"]["alcohol_pct"]
    rec["enrichment"]["alcohol_level"] = "medium high"
    v = to_flavor_vector(rec, "t:28b", "ds")
    assert v.basis["alcohol_warmth"] == "val:wine.alcohol_level_vfrac@1" and v.conf["alcohol_warmth"] == 0.12
    assert v.values["alcohol_warmth"] == ALCOHOL_LEVEL["medium-high"] / 100 and v.extras["abv_basis"] == "alcohol_level"
    rec["enrichment"]["alcohol_pct"] = 0  # "Zero Alcohol" states 0%: a value, not unknown
    assert to_flavor_vector(rec, "t:28c", "ds").values["alcohol_warmth"] == 0.0
    monkeypatch.setattr(wl, "alcohol_warmth_from_abv", lambda a: 0.4242)
    assert to_flavor_vector(PRIORAT, "t:28d", "ds").values["alcohol_warmth"] == 0.4242


def test_reason_precedence():  # N2
    template = {"primary_type": "white", "source": "wineops_basic_v1",
                "wine_structure": {"body": "light", "acidity": "high", "sweetness": "velvety"}, "sensory_profile": {}}
    v = to_flavor_vector(template, "t:n2", "ds")
    assert v.basis["astringency"] == "unknown:not_extracted"   # no tannin field in the row
    assert v.basis["sweetness"] == "unknown:unmapped"          # a word outside the vocabulary
    assert v.basis["fat"] == "unknown:not_assessed"            # not_assessed beats not_extracted
    rec = _copy(PRIORAT)
    rec["enrichment"].update(knowledge="unknown", tannins=None, sweetness="velvety")
    v = to_flavor_vector(rec, "t:n2b", "ds")
    assert v.basis["fat"] == "unknown:not_assessed"            # not_assessed beats generator_unknown
    assert v.basis["acidity"] == "unknown:generator_unknown"   # which beats not_extracted ...
    assert v.basis["astringency"] == "unknown:generator_unknown"   # ... and unmapped
    rec = _copy(PRIORAT)
    rec["enrichment"].update(alcohol_pct="about fourteen", alcohol_level="high")
    v = to_flavor_vector(rec, "t:n2c", "ds")
    assert v.basis["alcohol_warmth"] == "unknown:unmapped"     # a stated percentage wins over a level


def test_vector_origin_equals_card():  # 30'
    v = to_flavor_vector(PRIORAT, "t:30", "ds")
    check_vector_matches_card(v, "synthetic", "llm")
    tmpl = to_flavor_vector({"primary_type": "white", "source": "wineops_basic_v1", "wine_structure": {}}, "t:30b", "ds")
    with pytest.raises(ValueError, match="synthetic/template"):
        check_vector_matches_card(tmpl, "synthetic", "llm")
    rec = _valid_record()
    rec["provenance"]["origin"] = "real"
    with pytest.raises(ValueError, match="cannot produce 'real'"):
        FlavorVector.from_record(rec)


FORBIDDEN_FILL = [re.compile(r"\.fillna\(\s*0(?:\.0*)?\s*[,)]"), re.compile(r"values\[[^\]]+\]\s+or\s+0\b")]


def test_no_zero_fill():  # 12'
    rows = [to_flavor_vector(PRIORAT, f"t:{i}", "ds").to_record() for i in range(3)]
    rows[0]["astringency"] = 0.1
    df = pd.DataFrame(rows)
    assert pd.isna(df["fat"].astype(float).mean())             # an UNKNOWN column has no mean
    assert df["astringency"].mean() == pytest.approx((0.1 + 0.7 + 0.7) / 3)
    hits = [f"{p.relative_to(LAB)}:{n}" for p in (LAB / "flavorlab").rglob("*.py")
            for n, line in enumerate(p.read_text().splitlines(), 1) if any(r.search(line) for r in FORBIDDEN_FILL)]
    assert not hits, f"zero-fill of unknown cells: {hits}"


TINY = [PRIORAT, {"extracted": {"category": "beer"}, "enrichment": {"primary_type": "beer"}},
        {"extracted": {"name": "x"}, "enrichment": {**PRIORAT["enrichment"], "knowledge": "unknown"}}, {"extracted": {}}]


def test_v1_artifacts_untouched(tmp_path):  # N3
    out, reg, corpus = tmp_path / "processed", tmp_path / "REGISTRY.json", tmp_path / "corpus.json"
    out.mkdir()
    corpus.write_text(json.dumps(TINY))
    v1 = {n: f"v1 bytes {n}".encode() for n in ("wine_vectors_menu_corpus.v1.0.0.jsonl",
                                                 "wine_vectors_menu_corpus.v1.0.0.report.json")}
    for n, b in v1.items():
        (out / n).write_bytes(b)
    old = DatasetCard("wine_vectors_menu_corpus", "1.0.0 vectors", "synthetic", "llm", "s", "internal", "internal",
                      "adapter-1.0.0+schema-1.0.0+git:e25ebf537", sha256="e8" * 32, parents=["menu_corpus_enriched"])
    parent = DatasetCard("menu_corpus_enriched", "c", "synthetic", "llm", "s", "internal", "internal", "1")
    save_registry({c.dataset_id: c for c in (old, parent)}, reg)
    stats = adapt_wine_corpus(out, corpus=corpus, registry=reg)
    assert all((out / n).read_bytes() == b for n, b in v1.items())
    cards = load_registry(reg)
    assert cards["wine_vectors_menu_corpus"] == old and VECTOR_CARD == "wine_vectors_menu_corpus.v2.0.0"
    assert cards[VECTOR_CARD].n_records == stats["wine"] == 2 and not check_registry(reg)


def test_writer_refuses_a_vector_whose_origin_differs_from_its_card(tmp_path, monkeypatch):  # 30'
    import flavorlab.__main__ as cli
    corpus, reg = tmp_path / "corpus.json", tmp_path / "REGISTRY.json"
    corpus.write_text(json.dumps(TINY))
    tmpl = {"primary_type": "white", "source": "wineops_basic_v1", "wine_structure": {}}
    monkeypatch.setattr(cli, "to_flavor_vector", lambda rec, item_id, dataset_id: to_flavor_vector(tmpl, item_id, dataset_id))
    with pytest.raises(ValueError, match="its card"):
        adapt_wine_corpus(tmp_path, corpus=corpus, registry=reg)


@pytest.fixture(scope="module")
def corpus_run(tmp_path_factory):
    if not CORPUS.exists():
        pytest.skip("menu corpus not present")
    d = tmp_path_factory.mktemp("adapt")
    reg = d / "REGISTRY.json"
    shutil.copy(LAB / "data" / "REGISTRY.json", reg)
    stats = adapt_wine_corpus(d, registry=reg)
    rows = [json.loads(ln) for ln in open(d / "wine_vectors_menu_corpus.v2.0.0.jsonl")]
    return stats, rows


def test_coverage_counts_by_basis(corpus_run):  # 19
    stats, _ = corpus_run
    assert "non_null_by_dim" not in stats
    by = stats["basis_by_dim"]
    assert all(sum(by[d].values()) == stats["wine"] == 2097 for d in SCALAR_DIMS)
    assert all(by[d] == {"unknown:not_assessed": 2097} for d in NOT_ASSESSED)
    assert all(by[d]["unknown:generator_unknown"] == 78 for d in ASSESSABLE)
    assert by["alcohol_warmth"] == {"unknown:generator_unknown": 78, "val:abv_vfrac@1": 2018,
                                    "val:wine.alcohol_level_vfrac@1": 1}


def test_no_wine_zero_without_source_on_the_corpus(corpus_run):  # 5
    stats, rows = corpus_run
    assert len(rows) == stats["wine"] == 2097   # non-vacuous
    for r in rows:
        for d in NOT_ASSESSED:
            assert r[d] is None and r[f"{d}_conf"] == 0.0 and r[f"{d}_basis"] == "unknown:not_assessed"
    assert all(r["provenance"]["dataset_id"] == VECTOR_CARD for r in rows)


def test_pin_marks_untracked(tmp_path):  # N4
    git = ["git", "-C", str(tmp_path), "-c", "user.email=t@t", "-c", "user.name=t"]
    subprocess.run(git + ["init", "-q"], check=True)
    lab = tmp_path / "lab"
    lab.mkdir()
    (lab / "a.py").write_text("x = 1\n")
    subprocess.run(git + ["add", "lab/a.py"], check=True)
    subprocess.run(git + ["commit", "-q", "-m", "c"], check=True)
    clean = _git_head(tmp_path, lab)
    assert clean and not clean.endswith("+dirty") and clean != "unknown"
    (lab / "new.py").write_text("y = 2\n")          # untracked: describe --dirty would miss it
    assert _git_head(tmp_path, lab) == clean + "+dirty"


RETIRED_COPY = ("known zero", "ABV − 9", "(ABV-9)", "heat_spice", "bitterness_tannin", "wine_vectors_menu_corpus.v1.0.0")


def test_site_has_no_retired_copy():  # N5
    for p in (LAB / "site" / "template.html", LAB / "flavorlab" / "site.py"):
        text = p.read_text()
        hits = [t for t in RETIRED_COPY if t in text]
        assert not hits, f"{p.name} still carries 1.0.0 copy: {hits}"


def test_library_row_with_renamed_keys():
    row = {"primary_type": "red", "source": "menu_corpus",
           "wine_structure": {"body": "medium", "tannin": "high", "acidity": "medium-plus"},
           "sensory_profile": {"aromas": ["cherry", "rose"]},
           "data_enrichment": {"knowledge": "known"}}
    v = to_flavor_vector(row, "t:3", "ds")
    assert v.values["astringency"] == 0.9 and v.extras["tannin_claim"] == "high"  # singular `tannin` key is read
    assert v.values["acidity"] == 0.7  # WSET medium-plus
    assert v.aromas["fruit_red"] > 0 and v.aromas["floral"] > 0


def test_template_rows_get_template_confidence():
    row = {"primary_type": "white", "source": "wineops_basic_v1",
           "wine_structure": {"body": "light", "acidity": "high"}, "sensory_profile": {}}
    v = to_flavor_vector(row, "t:4", "ds")
    assert v.provenance["generator"] == "template" and v.conf["acidity"] == 0.05


def test_non_wine_is_filtered():
    assert is_wine(PRIORAT)
    beer = {"extracted": {"category": "beer"}, "enrichment": {"primary_type": "beer"}}
    assert not is_wine(beer)
    # The LLM calls a lager "sparkling" and a tequila "fortified"; the menu section wins.
    lager = {"extracted": {"category": "beer"}, "enrichment": {"primary_type": "sparkling"}}
    tequila = {"extracted": {"category": "tequila/mezcal"}, "enrichment": {"primary_type": "fortified"}}
    port = {"extracted": {"category": "port"}, "enrichment": {"primary_type": "fortified"}}
    assert not is_wine(lager) and not is_wine(tequila) and is_wine(port)


@pytest.mark.parametrize("desc,fams", [
    ("black cherry", ("fruit_black",)),
    ("red cherry", ("fruit_red",)),
    ("orange blossom", ("floral",)),
    ("orange peel", ("fruit_citrus",)),
    ("rosemary", ("herbal",)),
    ("green bell pepper", ("herbal",)),
    ("white pepper", ("spice",)),
    ("stone fruit", ("fruit_stone",)),
    ("wet stone", ("earthy",)),
    ("smoked meat", ("savory",)),
    ("red and black fruit", ("fruit_red", "fruit_black")),
    ("green apple", ("fruit_orchard",)),
    ("elegant", ()),
])
def test_lexicon_edge_cases(desc, fams):
    assert families_of(desc) == fams


def test_aroma_scores_normalised_and_structure_words_ignored():
    s = score_aromas({"primary_aromas": ["plum", "elegant"], "secondary_aromas": ["vanilla"]})
    assert s.contract["fruit_black"] == 1.0 and s.contract["oak_toast"] == pytest.approx(0.6)
    assert s.structure_words == 1 and not s.unmatched


def test_vector_rejects_bad_values():
    v = to_flavor_vector(PRIORAT, "t:1", "ds").to_record()
    v["acidity"] = 1.4
    with pytest.raises(ValueError):
        FlavorVector.from_record(v)
    v = to_flavor_vector(PRIORAT, "t:1", "ds").to_record()
    v["umami_conf"] = 0.5  # umami is None, so a confidence would be a lie
    with pytest.raises(ValueError):
        FlavorVector.from_record(v)


def test_registry_blocks_laundering(tmp_path):
    path = tmp_path / "REGISTRY.json"
    llm = DatasetCard("llm_set", "x", "synthetic", "llm", "s", "l", "internal", "1")
    laundered = DatasetCard("clean", "x", "derived", "transformation", "s", "l", "internal", "1", parents=["llm_set"])
    save_registry({"llm_set": llm, "clean": laundered}, path)
    problems = check_registry(path)
    assert any("parent 'llm_set' is synthetic" in p for p in problems)


def test_card_rejects_generator_origin_mismatch():
    with pytest.raises(ValueError):
        DatasetCard("x", "x", "real", "llm", "s", "l", "open", "1").validate()
    with pytest.raises(ValueError):
        DatasetCard("x", "x", "synthetic", "simulator", "s", "l", "open", "1").validate()  # no seed


def test_site_loads_through_the_schema_gate(tmp_path):  # S4: a stale vector file fails the build
    from flavorlab import site
    rec = to_flavor_vector(PRIORAT, "menu_corpus:69", "ds").to_record()
    del rec["fat_basis"]
    (tmp_path / f"wine_vectors_menu_corpus.v{wl.WINE_ADAPTER_VERSION}.jsonl").write_text(json.dumps(rec) + "\n")
    with pytest.raises(ValueError, match="fat_basis"):
        site._examples(tmp_path, CORPUS)
