"""Wine module -> flavor space (adapter version WINE_ADAPTER_VERSION).

Reads either shape the wine module holds:
- a `master_wine_library` row: `wine_structure`, `sensory_profile`, `data_enrichment`;
- a menu-corpus record from datasets/menu_corpus/enriched/enriched.json:
  `{"extracted": {...}, "enrichment": {...}}`.

What the values are (phase-0 map, docs/WINE_MODULE_MAP.md): every sensory field
in the wine module is an LLM or template guess made from a menu line. Nothing
was measured. So every vector this adapter emits is origin "synthetic",
generator "llm" or "template", and its confidences are priors, not calibrated
probabilities. Phase 5 calibrates them against real data.

Ordinal scales are bin midpoints (a 5-level scale maps to 0.1/0.3/0.5/0.7/0.9)
so an ordinal level never claims an extreme it does not state. Sweetness is
anchored to the EU 2019/33 sugar bands instead, on a compressed scale, because
most wine sits in the first band.
"""

from __future__ import annotations

import re
from typing import Mapping

from ..lexicon import AROMA_LEXICON_VERSION, score_aromas
from ..space import SCALAR_DIMS, FlavorVector

WINE_ADAPTER_VERSION = "1.0.0"

WINE_TYPES = frozenset({"red", "white", "rose", "rosé", "sparkling", "orange", "dessert", "fortified", "sweet"})

# Five vocabularies disagree (map A §1b); all of them are folded in here.
BODY = {"light": 0.1, "medium-light": 0.3, "light-medium": 0.3, "medium": 0.5, "medium-full": 0.7,
        "medium-plus": 0.7, "full": 0.9}
ACIDITY = {"low": 0.1, "medium-low": 0.3, "medium-minus": 0.3, "medium": 0.5, "medium-high": 0.7,
           "medium-plus": 0.7, "high": 0.9}
TANNIN = {"none": 0.0, "low": 0.2, "soft": 0.3, "medium-low": 0.3, "medium-minus": 0.3, "medium": 0.5,
          "medium-high": 0.7, "medium-plus": 0.7, "firm": 0.7, "grippy": 0.75, "high": 0.9}
# EU 2019/33: dry <= 4 g/L (or <= 9 with acidity), medium-dry <= 12, medium <= 45, sweet > 45.
SWEETNESS = {"bone-dry": 0.0, "dry": 0.05, "off-dry": 0.2, "medium-dry": 0.2, "medium-sweet": 0.45,
             "medium": 0.45, "sweet": 0.75, "luscious": 0.95}
INTENSITY = {"delicate": 0.2, "light": 0.2, "moderate": 0.5, "medium": 0.5, "moderate-pronounced": 0.7,
             "pronounced": 0.85}
ALCOHOL_LEVEL = {"low": 10.5, "medium-low": 11.75, "medium": 12.75, "medium-high": 13.75, "high": 14.75}

# Prior confidence by how the generator said it knew the wine. These are
# uncalibrated priors chosen by the lab, deliberately lower than the loader's
# 0.80/0.50/0.0 (load_enriched_wines.py:52), because no gold set backs either.
KNOWLEDGE_CONF = {"known": 0.5, "inferred": 0.3, "unknown": 0.0, None: 0.15}
TEMPLATE_CONF = 0.05


def _lvl(table: Mapping[str, float], raw: object) -> float | None:
    if raw is None:
        return None
    key = str(raw).strip().lower().replace("_", "-").replace(" ", "-")
    return table.get(key)


def abv_to_heat(abv: float | None) -> float | None:
    """Alcohol burn on 0..1: 9% -> 0, 12.5% -> 0.5, 16%+ -> 1 (spirits saturate)."""
    if abv is None:
        return None
    try:
        a = float(abv)
    except (TypeError, ValueError):
        return None
    if a <= 0:
        return None
    return round(min(1.0, max(0.0, (a - 9.0) / 7.0)), 4)


def _normalise(record: Mapping) -> tuple[dict, dict, dict, dict]:
    """Return (structure, sensory, enrichment_meta, identity) for either input shape."""
    if "enrichment" in record or "extracted" in record:
        e = dict(record.get("enrichment") or {})
        x = dict(record.get("extracted") or {})
        structure = {k: e.get(k) for k in ("body", "sweetness", "acidity", "tannins", "texture", "finish",
                                             "alcohol_pct", "alcohol_level")}
        sensory = {k: e.get(k) for k in ("primary_aromas", "secondary_aromas", "tertiary_aromas", "flavor_profile",
                                           "aroma_complexity", "flavor_intensity")}
        meta = {"knowledge": e.get("knowledge"), "source": "menu_corpus_llm",
                "in_session": record.get("enrichment_source") == "in_session"}
        identity = {"name": x.get("name"), "producer": x.get("producer"), "vintage": x.get("vintage"),
                    "primary_type": e.get("primary_type") or x.get("category"), "region": e.get("region"),
                    "country": e.get("country"), "grape_variety": e.get("grape_variety"),
                    "menu_category": x.get("category")}
        return structure, sensory, meta, identity
    structure = dict(record.get("wine_structure") or {})
    sensory = dict(record.get("sensory_profile") or {})
    # Two writers renamed keys (map A §1c): `tannin` for `tannins`, `aromas` for `primary_aromas`.
    if "tannins" not in structure and "tannin" in structure:
        structure["tannins"] = structure["tannin"]
    if "primary_aromas" not in sensory and "aromas" in sensory:
        sensory["primary_aromas"] = sensory["aromas"]
    if "flavor_profile" not in sensory and "palate" in sensory and isinstance(sensory["palate"], list):
        sensory["flavor_profile"] = sensory["palate"]
    de = dict(record.get("data_enrichment") or {})
    meta = {"knowledge": de.get("knowledge"), "source": record.get("source") or de.get("source"),
            "in_session": False}
    identity = {k: record.get(k) for k in ("name", "producer", "vintage", "primary_type", "region", "country",
                                            "grape_variety")}
    return structure, sensory, meta, identity


# The LLM files spirits under "fortified" and beers under "sparkling" (measured
# 2026-10-02: 9 beers, 16 tequilas, 8 bourbons, 8 cognacs among others), so the
# printed menu section overrules its primary_type whenever the section names a
# non-wine drink. Vermouth and other aromatised wines are held out of v1.
NON_WINE_SECTION = re.compile(
    r"beer|lager|ale\b|cider|sake|agave|tequila|mezcal|amaro|brandy|cognac|armagnac|calvados|grappa|bourbon|"
    r"\brye\b|scotch|whisk|rum\b|vodka|\bgin\b|liqueur|cordial|ap[ée]r[i]?tivo|apertivo|digestivo|vermouth|"
    r"non-alcoholic|cocktail|spirit"
)


def is_wine(record: Mapping) -> bool:
    _, _, _, ident = _normalise(record)
    t = (ident.get("primary_type") or "").strip().lower()
    if t not in WINE_TYPES:
        return False
    section = (ident.get("menu_category") or "").strip().lower()
    return not NON_WINE_SECTION.search(section)


def to_flavor_vector(record: Mapping, item_id: str, dataset_id: str) -> FlavorVector:
    structure, sensory, meta, ident = _normalise(record)
    source = (meta.get("source") or "").lower()
    templated = source.startswith("wineops_basic") or source == "template"
    base_conf = TEMPLATE_CONF if templated else KNOWLEDGE_CONF.get(meta.get("knowledge"), KNOWLEDGE_CONF[None])

    abv = structure.get("alcohol_pct")
    abv_basis = "alcohol_pct"
    if abv is None and structure.get("alcohol_level") is not None:
        abv = ALCOHOL_LEVEL.get(str(structure["alcohol_level"]).lower())
        abv_basis = "alcohol_level"

    values: dict[str, float | None] = {
        "acidity": _lvl(ACIDITY, structure.get("acidity")),
        "sweetness": _lvl(SWEETNESS, structure.get("sweetness")),
        "bitterness_tannin": _lvl(TANNIN, structure.get("tannins")),
        # Physical fact, not a guess: wine carries no fat and negligible sodium.
        "fat": 0.0,
        "salt": 0.0,
        # Nothing in the wine module measures umami; unknown, not zero.
        "umami": None,
        "body": _lvl(BODY, structure.get("body")),
        "intensity": _lvl(INTENSITY, sensory.get("flavor_intensity")),
        "heat_spice": abv_to_heat(abv),
    }
    conf: dict[str, float] = {}
    for d in SCALAR_DIMS:
        if values[d] is None:
            conf[d] = 0.0
        elif d in ("fat", "salt"):
            conf[d] = 0.9
        elif d == "heat_spice":
            # An LLM's ABV sits on 0.5% steps (map A §3): a prior, weaker than its ordinals.
            conf[d] = round(base_conf * (0.6 if abv_basis == "alcohol_pct" else 0.4), 4)
        else:
            conf[d] = base_conf
    if base_conf == 0.0:
        # The generator said it did not know this wine: keep nothing it guessed.
        values = {d: (values[d] if d in ("fat", "salt") else None) for d in SCALAR_DIMS}
        conf = {d: (conf[d] if d in ("fat", "salt") else 0.0) for d in SCALAR_DIMS}

    aroma = score_aromas(sensory)
    any_aroma = aroma.matched > 0
    aroma_conf = base_conf if any_aroma else 0.0
    aromas = aroma.contract if (any_aroma and base_conf > 0) else {f: 0.0 for f in aroma.contract}

    return FlavorVector(
        item_id=item_id,
        item_kind="wine",
        values=values,
        conf=conf,
        aromas=aromas,
        aroma_conf=aroma_conf,
        provenance={
            "dataset_id": dataset_id,
            "origin": "synthetic",
            "generator": "template" if templated else "llm",
            "knowledge": str(meta.get("knowledge")),
            "adapter": f"wine_library/{WINE_ADAPTER_VERSION}",
            "lexicon": AROMA_LEXICON_VERSION,
        },
        extras={
            "identity": {k: v for k, v in ident.items() if v not in (None, "")},
            "aroma_proposed": aroma.proposed if base_conf > 0 else {},
            "aroma_unmatched": sorted(aroma.unmatched),
            "abv_basis": abv_basis if abv is not None else None,
            "in_session": bool(meta.get("in_session")),
        },
    )
