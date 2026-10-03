import json

import pytest

from flavorlab.adapters.wine_library import abv_to_heat, is_wine, to_flavor_vector
from flavorlab.lexicon import families_of, score_aromas
from flavorlab.provenance import DatasetCard, check_registry, save_registry
from flavorlab.space import AROMA_FAMILIES, SCALAR_DIMS, FlavorVector

PRIORAT = {  # enriched.json record 64 (AVEC West Loop menu), abridged
    "extracted": {"name": "Celler Cesca Vicent", "producer": "Celler Cesca Vicent", "category": "red",
                  "vintage": "2020"},
    "enrichment": {"knowledge": "inferred", "primary_type": "red", "body": "full", "sweetness": "dry",
                   "acidity": "medium", "tannins": "medium-high", "alcohol_pct": 14.5,
                   "primary_aromas": ["dark cherry", "blackberry", "slate"], "secondary_aromas": ["licorice"],
                   "tertiary_aromas": [], "flavor_intensity": "pronounced", "flavor_profile": ["dark fruit"]},
}


def test_vector_roundtrip_and_contract():
    v = to_flavor_vector(PRIORAT, "t:1", "ds")
    assert set(v.values) == set(SCALAR_DIMS) and set(v.aromas) == set(AROMA_FAMILIES)
    again = FlavorVector.from_record(json.loads(json.dumps(v.to_record())))
    assert again == v


def test_priorat_values():
    v = to_flavor_vector(PRIORAT, "t:1", "ds")
    assert v.values["body"] == 0.9 and v.values["acidity"] == 0.5 and v.values["bitterness_tannin"] == 0.7
    assert v.values["sweetness"] == 0.05
    assert v.values["fat"] == 0.0 and v.values["salt"] == 0.0 and v.values["umami"] is None
    assert v.conf["umami"] == 0.0
    assert v.values["heat_spice"] == pytest.approx((14.5 - 9) / 7, abs=1e-4)
    assert v.aromas["fruit_black"] == 1.0
    assert v.aromas["fruit_red"] == 0.0  # "dark cherry" must not leak into red fruit
    assert v.provenance["origin"] == "synthetic" and v.provenance["generator"] == "llm"


def test_unknown_knowledge_keeps_no_guess():
    rec = json.loads(json.dumps(PRIORAT))
    rec["enrichment"]["knowledge"] = "unknown"
    v = to_flavor_vector(rec, "t:2", "ds")
    assert all(v.values[d] is None for d in SCALAR_DIMS if d not in ("fat", "salt"))
    assert v.aroma_conf == 0.0 and max(v.aromas.values()) == 0.0


def test_library_row_with_renamed_keys():
    row = {"primary_type": "red", "source": "menu_corpus",
           "wine_structure": {"body": "medium", "tannin": "high", "acidity": "medium-plus"},
           "sensory_profile": {"aromas": ["cherry", "rose"]},
           "data_enrichment": {"knowledge": "known"}}
    v = to_flavor_vector(row, "t:3", "ds")
    assert v.values["bitterness_tannin"] == 0.9  # singular `tannin` key is read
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


def test_heat_scale():
    assert abv_to_heat(9) == 0.0 and abv_to_heat(12.5) == 0.5 and abv_to_heat(40) == 1.0
    assert abv_to_heat(None) is None and abv_to_heat(0) is None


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
