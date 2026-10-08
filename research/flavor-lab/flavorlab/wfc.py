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

F1 is the Part B term of a still wine, scored as dry / medium dry / sweet+
(card wfc_eu_term_still_v2, primary; docs/evidence/design/F1-LABEL-DECISION.md).
WFC has no total acidity, so the term is only set-identified by stated sugar.
Every wine must carry at least 3.5 g/l total acidity (Regulation (EU)
1308/2013, Annex VII Part II 1(d)), and a stated integer x is read as true sugar
in [x - 0.5, x + 0.5]. The admissible set is then <= 5 {dry}; 6-9 {dry, medium
dry}; 10-13 {medium dry}; 14-18 {medium dry, sweet+}; >= 19 {sweet+}. A
singleton is the label whatever Alko says; a two-class set takes Alko's band
when it lies in the set; any other row is excluded and counted.

The strict limits (no acidity extension), card wfc_eu_band_still_v1, are kept
as f1_v1: descriptive only, and the stratum of the frozen split. A wine at 5-9
g/l that is legally dry is labelled medium dry there. The regulation lists
45 g/l under both medium sweet and sweet; the two are merged for scoring, so the
tie is moot.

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
F1_CLASSES = ("dry", "medium dry", "sweet+")
# Regulation (EU) 1308/2013, Annex VII Part II 1(d): total acidity, as tartaric acid, not below 3.5 g/l.
TA_FLOOR_GL = 3.5
F1_BASES = ("sugar", "sugar_override", "alko", "excluded_unidentified", "excluded_alko_outside")


def eu_still_band(sugar_gl: float) -> str:
    """Annex III Part B, strict limits (no acidity extension)."""
    if sugar_gl <= 4:
        return "dry"
    if sugar_gl <= 12:
        return "medium dry"
    if sugar_gl <= 45:
        return "medium sweet"
    return "sweet"


def eu_still_admissible(x: float, ta_floor: float = TA_FLOOR_GL, rounding: str = "nearest") -> frozenset[str]:
    """F1 classes Part B allows for stated sugar x when total acidity is unknown but >= ta_floor.

    Part B: dry if sugar <= 4, or <= 9 with acidity >= sugar - 2; medium dry if
    <= 12, or <= 18 with acidity >= sugar - 10; sweeter otherwise. A stated whole
    number is an interval of true sugar: [x - 0.5, x + 0.5] when rounded to
    nearest, [x, x + 1) when truncated. A stated fraction is taken as exact.
    tests/test_m0_contract.py checks this closed form against the literal rule.
    """
    if rounding not in ("nearest", "truncate"):
        raise ValueError(f"rounding {rounding!r}: nearest or truncate")
    x = float(x)
    if not x.is_integer():
        lo, hi = x, x
    elif rounding == "nearest":
        lo, hi = max(0.0, x - 0.5), x + 0.5
    else:
        lo, hi = x, x + 1
    out = set()
    if lo <= 9:
        out.add("dry")
    if hi > max(4, ta_floor + 2) and lo <= 18:
        out.add("medium dry")
    if hi > max(12, ta_floor + 10):
        out.add("sweet+")
    return frozenset(out)


def f1_v2(x: float, alko_dryness, *, ta_floor: float = TA_FLOOR_GL, rounding: str = "nearest",
          alko_on_conflict: bool = False) -> tuple[str | None, str]:
    """The v2 label and its basis (one of F1_BASES) for stated sugar x and Alko's band.

    1. S = eu_still_admissible(x). 2. A singleton is the label: basis `sugar`,
    or `sugar_override` when Alko's scored band disagrees. 3. A two-class S takes
    Alko's band when it lies in S: basis `alko`. 4. Anything else is excluded.
    The keyword-only ta_floor, rounding and alko_on_conflict go beyond the
    decided signature f1_v2(x, alko_dryness); they exist only for the v2
    report's count tables, and the label always uses the defaults.
    """
    s = eu_still_admissible(x, ta_floor, rounding)
    a = F1_SCORED.get(alko_dryness) if isinstance(alko_dryness, str) else None
    if len(s) == 1:
        (c,) = s
        if a is None or a == c:
            return c, "sugar"
        return (a if alko_on_conflict else c), "sugar_override"
    if a is not None and a in s:
        return a, "alko"
    return None, "excluded_alko_outside" if a is not None else "excluded_unidentified"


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
    """One row per wine: identity, the derived F1/F2 labels, Alko's F3/F4, and the stratum.

    f1 is v2 (primary); f1_v1 is the strict band, kept descriptive. The stratum
    reads f1_v1 so that freeze() re-draws the identical wfc_producer_v1 split.
    """
    out = pd.DataFrame({"url": d["url"], "title": d["title"], "type": d["type"], "sugar_gl": d["sugar"],
                        "group": d["title"].map(producer_key)})
    still = d["type"].isin(STILL_TYPES)
    sparkling = d["type"] == "sparkling"
    out["f1_eu_band"] = d["sugar"].where(still).map(eu_still_band, na_action="ignore")
    out["f1_v1"] = out["f1_eu_band"].map(F1_SCORED)
    v2 = [f1_v2(x, a) if ok else (None, None) for x, a, ok in
          zip(d["sugar"], d["dryness"].replace("", pd.NA), still & d["sugar"].notna())]
    out["f1"] = pd.Series([v[0] for v in v2], index=d.index, dtype=object)
    out["f1_basis"] = pd.Series([v[1] for v in v2], index=d.index, dtype=object)
    out["f1_admissible"] = pd.Series(
        ["|".join(c for c in F1_CLASSES if c in eu_still_admissible(x)) if ok else None
         for x, ok in zip(d["sugar"], still & d["sugar"].notna())], index=d.index, dtype=object)
    out["f1_sugar_only"] = out["f1"].where(out["f1_basis"].isin(["sugar", "sugar_override"]))
    out["f2"] = d["sugar"].where(sparkling).map(eu_sparkling_dosage, na_action="ignore")
    # Red acidity carries no labels in WFC; F3 is non-red by construction.
    out["f3"] = d["acidity"].where(d["type"] != "red").map(F3_SCORED)
    out["f4"] = d["body"].map(F4_SCORED)
    out["alko_dryness"] = d["dryness"].replace("", pd.NA)
    out["alko_acidity"] = d["acidity"].replace("", pd.NA)
    band = out["f1_v1"].fillna(out["f2"]).fillna(d["type"].where(d["type"] == DESSERT))
    out["stratum"] = (d["type"] + "|" + band.fillna("none") + "|f3=" + out["f3"].notna().astype(int).astype(str)
                      + "|f4=" + out["f4"].notna().astype(int).astype(str))
    return out
