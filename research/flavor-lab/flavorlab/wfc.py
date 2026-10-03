"""SommBench WFC (Alko) as M1's test set: labels, producer groups, strata.

F1 and F2 are *derived* labels: a stated sugar value (g/l, published by Alko)
put through the EU's labelling thresholds. The thresholds were checked against
Commission Delegated Regulation (EU) 2019/33, Annex III, as adopted
(legislation.gov.uk/eur/2019/33/annex/III/adopted, read 2026-10-02):

  Part B, still wine         dry <= 4 (or <= 9 when total acidity is at most 2 g/l
                             below the sugar); medium dry <= 12 (or <= 18 when
                             acidity is at most 10 g/l below it); medium sweet
                             <= 45; sweet >= 45.
  Part A, sparkling wine     brut nature < 3; extra brut 0-6; brut < 12; extra dry
                             12-17; dry 17-32; demi-sec 32-50; doux > 50.

WFC has no total acidity, so the acidity-conditional extensions cannot be
applied and the strict limits are used. A wine at 5-9 g/l that is legally dry
is therefore labelled medium dry; the validation report measures how often
that happens against Alko's own band. The regulation lists 45 g/l under both
medium sweet and sweet; the two are merged for scoring, so the tie is moot.

F3 (acidity) and F4 (body) are Alko's own bands, used as published.
"""

from __future__ import annotations

import re
import unicodedata

import pandas as pd

from .sources import fetch, raw_path

STILL_TYPES = ("white", "red", "rose")
DESSERT = "dessert/fortified"

# Scoring classes (LAB-PROGRAM.md section 10.3). Merges are part of the
# pre-registration, not chosen after seeing a model.
F1_SCORED = {"dry": "dry", "medium dry": "medium dry", "medium sweet": "sweet+", "sweet": "sweet+"}
F3_SCORED = {"slightly acidic": "low/medium", "medium acidic": "low/medium", "acidic": "acidic",
             "very acidic": "very acidic"}
F4_SCORED = {"light bodied": "light", "medium bodied": "medium", "full bodied": "full"}


def eu_still_band(sugar_gl: float) -> str:
    """Annex III Part B, strict limits (no acidity extension)."""
    if sugar_gl <= 4:
        return "dry"
    if sugar_gl <= 12:
        return "medium dry"
    if sugar_gl <= 45:
        return "medium sweet"
    return "sweet"


def eu_sparkling_dosage(sugar_gl: float) -> str:
    """Annex III Part A collapsed to F2's two classes: brut or drier (< 12 g/l) vs sweeter."""
    return "brut_or_drier" if sugar_gl < 12 else "sweeter"


def producer_key(title: str) -> str:
    """First two tokens of the accent-folded, vintage-stripped title.

    Crude on purpose: "Domaine de ..." titles collapse into one group. Merging
    two producers only makes the split more conservative; splitting one
    producer across dev and test would leak.
    """
    t = unicodedata.normalize("NFKD", title).encode("ascii", "ignore").decode().lower()
    t = re.sub(r"\b(19|20)\d{2}\b", " ", t)
    return " ".join(re.findall(r"[a-z0-9]+", t)[:2])


def load() -> pd.DataFrame:
    fetch("sommbench_wfc")
    return pd.read_parquet(raw_path("sommbench_wfc", "wfc-test.parquet"))


def labels(d: pd.DataFrame) -> pd.DataFrame:
    """One row per wine: identity, the derived F1/F2 labels, Alko's F3/F4, and the stratum."""
    out = pd.DataFrame({"url": d["url"], "title": d["title"], "type": d["type"], "sugar_gl": d["sugar"],
                        "group": d["title"].map(producer_key)})
    still = d["type"].isin(STILL_TYPES)
    sparkling = d["type"] == "sparkling"
    out["f1_eu_band"] = d["sugar"].where(still).map(eu_still_band, na_action="ignore")
    out["f1"] = out["f1_eu_band"].map(F1_SCORED)
    out["f2"] = d["sugar"].where(sparkling).map(eu_sparkling_dosage, na_action="ignore")
    # Red acidity carries no labels in WFC; F3 is non-red by construction.
    out["f3"] = d["acidity"].where(d["type"] != "red").map(F3_SCORED)
    out["f4"] = d["body"].map(F4_SCORED)
    out["alko_dryness"] = d["dryness"].replace("", pd.NA)
    band = out["f1"].fillna(out["f2"]).fillna(d["type"].where(d["type"] == DESSERT))
    out["stratum"] = (d["type"] + "|" + band.fillna("none") + "|f3=" + out["f3"].notna().astype(int).astype(str)
                      + "|f4=" + out["f4"].notna().astype(int).astype(str))
    return out
