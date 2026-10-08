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

Adapter 2.0.0 emits schema 1.1.0 (ADR 0263 rulings 17-19,
docs/evidence/design/ABSENT-DIMS-RECHECK.md §3.4): every cell carries a basis;
fat, salt, umami, pungency and bitterness are unknown:not_assessed, because the
wine module holds no field for them; astringency is the tannin claim alone;
alcohol_warmth is ABV / 100.
"""

from __future__ import annotations

import re
from typing import Mapping

from ..lexicon import AROMA_LEXICON_VERSION, score_aromas
from ..space import SCALAR_DIMS, FlavorVector, alcohol_warmth_from_abv, unknown

WINE_ADAPTER_VERSION = "2.0.0"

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

# Dims the wine module has no input field for (ruling 17). Never written as 0.0.
NOT_ASSESSED = ("bitterness", "fat", "salt", "umami", "pungency")
# The generator's ABV sits on 0.5% steps (map A §3): a prior, weaker than its ordinals.
# A percentage goes through the shared transform (one method name across kinds);
# a level first reads the wine-calibrated ALCOHOL_LEVEL table, hence `wine.`.
ABV_CONF = {"alcohol_pct": 0.6, "alcohol_level": 0.4}
ABV_BASIS = {"alcohol_pct": "val:abv_vfrac@1", "alcohol_level": "val:wine.alcohol_level_vfrac@1"}


def _key(raw: object) -> str:
    return str(raw).strip().lower().replace("_", "-").replace(" ", "-")


def _absent(raw: object) -> bool:
    return raw is None or (isinstance(raw, str) and not raw.strip())


def _ordinal(table: Mapping[str, float], raw: object, method: str, base: float) -> tuple[float | None, float, str]:
    """One ordinal cell: (value, conf, basis), with not_extracted ahead of unmapped."""
    if _absent(raw):
        return None, 0.0, unknown("not_extracted")
    v = table.get(_key(raw))
    if v is None:
        return None, 0.0, unknown("unmapped")
    return v, base, f"val:wine.{method}@1"


def _alcohol(structure: Mapping, base: float) -> tuple[float | None, float, str, float | None, str | None]:
    """(value, conf, basis, abv used, which field). A stated percentage wins over a stated level."""
    if not _absent(structure.get("alcohol_pct")):
        field, abv = "alcohol_pct", structure["alcohol_pct"]
    elif not _absent(structure.get("alcohol_level")):
        field, abv = "alcohol_level", ALCOHOL_LEVEL.get(_key(structure["alcohol_level"]))
    else:
        return None, 0.0, unknown("not_extracted"), None, None
    w = alcohol_warmth_from_abv(abv)
    if w is None:
        return None, 0.0, unknown("unmapped"), None, field
    return w, round(base * ABV_CONF[field], 4), ABV_BASIS[field], float(abv), field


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

    cells: dict[str, tuple[float | None, float, str]] = {
        "acidity": _ordinal(ACIDITY, structure.get("acidity"), "acidity_ordinal", base_conf),
        "sweetness": _ordinal(SWEETNESS, structure.get("sweetness"), "sweetness_ordinal", base_conf),
        # The tannin component only; "none" is the source's asserted zero (ruling 19).
        "astringency": _ordinal(TANNIN, structure.get("tannins"), "tannin_ordinal", base_conf),
        "body": _ordinal(BODY, structure.get("body"), "body_ordinal", base_conf),
        "intensity": _ordinal(INTENSITY, sensory.get("flavor_intensity"), "intensity_ordinal", base_conf),
    }
    for d in NOT_ASSESSED:
        cells[d] = (None, 0.0, unknown("not_assessed"))
    warmth, warmth_conf, warmth_basis, abv, abv_field = _alcohol(structure, base_conf)
    cells["alcohol_warmth"] = (warmth, warmth_conf, warmth_basis)
    tannin_claim = None if _absent(structure.get("tannins")) else str(structure["tannins"])
    if base_conf == 0.0:
        # The generator said it did not know this wine: keep nothing it guessed.
        # not_assessed outranks generator_unknown, so the five blank dims keep it.
        cells = {d: c if d in NOT_ASSESSED else (None, 0.0, unknown("generator_unknown")) for d, c in cells.items()}
        abv = abv_field = tannin_claim = None
    values = {d: cells[d][0] for d in SCALAR_DIMS}
    conf = {d: cells[d][1] for d in SCALAR_DIMS}
    basis = {d: cells[d][2] for d in SCALAR_DIMS}

    aroma = score_aromas(sensory)
    any_aroma = aroma.matched > 0
    aroma_conf = base_conf if any_aroma else 0.0
    aromas = aroma.contract if (any_aroma and base_conf > 0) else {f: 0.0 for f in aroma.contract}

    return FlavorVector(
        item_id=item_id,
        item_kind="wine",
        values=values,
        conf=conf,
        basis=basis,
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
            "abv": abv,
            "abv_basis": abv_field if abv is not None else None,
            "tannin_claim": tannin_claim,
            "in_session": bool(meta.get("in_session")),
        },
    )
