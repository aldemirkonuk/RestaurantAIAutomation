"""M0 for WFC: derived label files + cards, the frozen producer split, and the dev validation report.

Runs in this order so nothing reads a partition before the split is frozen:
1. derive F1 (still EU band) and F2 (sparkling dosage) from stated sugar, write
   them under data/processed/ and card them as derived from sommbench_wfc;
2. freeze split wfc_producer_v1 (seed 20261002, producer groups, strata from
   wfc.labels) or verify that a re-draw reproduces the frozen one;
3. on **dev only**, compare the derived bands with Alko's own dryness band and
   write the validation report the guard requires of a derived test label.

F2's comparison mapping was fixed before Alko's sparkling dryness values were
looked at: Alko "dry" -> brut_or_drier, any other band -> sweeter. If Alko
uses still-wine words for sparkling, the crosstab shows it.
"""

from __future__ import annotations

import json

import pandas as pd

from . import wfc
from .baselines import dev_ladder
from .conditions import CONDITIONS, MENU_EXTRACTED, freeze_mask, menu_presence
from .provenance import LAB_ROOT, DatasetCard, sha256_of, upsert
from .sources import SOURCES, raw_path
from .splits import freeze, load_split, partition_mask

SEED = 20261002
SPLIT_ID = "wfc_producer_v1"
MASK_ID = "wfc_cmenu_mask_v1"
LABEL_VERSION = "1"
PROCESSED = LAB_ROOT / "data" / "processed"
REPORT = LAB_ROOT / "results" / "m0" / f"wfc_label_validation.v{LABEL_VERSION}.json"
FILLRATES = LAB_ROOT / "results" / "m0" / "menu_fillrates.v1.json"
BASELINES = LAB_ROOT / "results" / "m0" / "baselines_dev.v1.json"
F2_ALKO_MAP = {"dry": "brut_or_drier", "medium dry": "sweeter", "medium sweet": "sweeter", "sweet": "sweeter"}


def _source_sha() -> str:
    return SOURCES["sommbench_wfc"].files[0].sha256


def _crosstab(a: pd.Series, b: pd.Series) -> dict:
    t = pd.crosstab(a, b)
    return {str(i): {str(j): int(t.loc[i, j]) for j in t.columns} for i in t.index}


def validation(lab: pd.DataFrame, dev: pd.Series) -> dict:
    f1 = lab[dev & lab["f1_eu_band"].notna() & lab["alko_dryness"].notna()]
    f1_scored_alko = f1["alko_dryness"].map(wfc.F1_SCORED)
    off = f1[f1["f1_eu_band"] != f1["alko_dryness"]]
    f2 = lab[dev & lab["f2"].notna()]
    f2_alko = f2["alko_dryness"].map(F2_ALKO_MAP)
    f2_both = f2_alko.notna()
    return {
        "split": SPLIT_ID, "partition": "dev", "label_version": LABEL_VERSION,
        "f1": {"n_dev_still": int((dev & lab["f1_eu_band"].notna()).sum()), "n_with_alko_band": int(len(f1)),
               "exact_agreement_4band": round(float((f1["f1_eu_band"] == f1["alko_dryness"]).mean()), 3),
               "agreement_scored_classes": round(float((f1["f1"] == f1_scored_alko).mean()), 3),
               "crosstab_eu_vs_alko": _crosstab(f1["f1_eu_band"], f1["alko_dryness"]),
               "disagreements_by_sugar_gl": {str(k): int(v) for k, v in off["sugar_gl"].value_counts().sort_index().items()}},
        "f2": {"n_dev_sparkling": int(len(f2)), "n_with_alko_band": int(f2_both.sum()),
               "agreement_declared_map": (round(float((f2["f2"][f2_both] == f2_alko[f2_both]).mean()), 3)
                                          if f2_both.any() else None),
               "crosstab_eu_vs_alko": _crosstab(f2["f2"], f2["alko_dryness"].fillna("(blank)"))},
        "reading": "Agreement measures how Alko's band relates to the EU strict limits on the same stated sugar. "
                   "It is not a pass mark: the EU band is the label; Alko's band is the check.",
    }


def run() -> dict:
    lab = wfc.labels(wfc.load())
    PROCESSED.mkdir(parents=True, exist_ok=True)
    files = {
        "wfc_eu_band_still_v1": (lab[lab["f1"].notna()][["url", "sugar_gl", "f1_eu_band", "f1"]],
                                 "SommBench WFC still wines: EU 2019/33 Annex III Part B band from stated sugar",
                                 "Strict limits (dry <= 4, medium dry <= 12, medium sweet <= 45, sweet above); the "
                                 "acidity extensions cannot apply because WFC has no total acidity. Scoring merges "
                                 "medium sweet with sweet. Dessert/fortified excluded."),
        "wfc_eu_dosage_sparkling_v1": (lab[lab["f2"].notna()][["url", "sugar_gl", "f2"]],
                                       "SommBench WFC sparkling wines: EU 2019/33 Annex III Part A dosage, brut or drier vs sweeter",
                                       "brut_or_drier = sugar < 12 g/l (brut nature, extra brut, brut); sweeter = "
                                       "extra dry and above."),
    }
    out = {}
    split_rows = None
    for cid, (frame, title, how) in files.items():
        path = PROCESSED / f"{cid}.csv"
        frame.to_csv(path, index=False)
        out[cid] = {"rows": int(len(frame)), "path": str(path.relative_to(LAB_ROOT))}
        upsert(DatasetCard(
            dataset_id=cid, title=title, origin="derived", generator="transformation",
            source="python -m flavorlab m0-wfc (flavorlab/wfc.py thresholds, checked against Regulation (EU) "
                   "2019/33 Annex III as adopted, legislation.gov.uk/eur/2019/33/annex/III/adopted, 2026-10-02)",
            licence="inherits CC BY-NC 4.0 from sommbench_wfc", licence_class="non_commercial",
            version=f"labels-v{LABEL_VERSION}", n_records=int(len(frame)), sha256=sha256_of(path),
            parents=["sommbench_wfc"], validation=str(REPORT.relative_to(LAB_ROOT)),
            notes=how + " Eval-only (ADR 0263 ruling 11).",
        ))
    manifest = freeze(SPLIT_ID, lab["url"], lab["group"], lab["stratum"], seed=SEED, source_sha256=_source_sha(),
                      method="StratifiedGroupKFold(10, shuffle) by producer_key; folds 0-2 dev, 3-9 test; "
                             "strata = type | F1/F2 band | F3 present | F4 present")
    dev = pd.Series(partition_mask(manifest, lab["url"], "dev"), index=lab.index)
    presence = menu_presence()
    FILLRATES.parent.mkdir(parents=True, exist_ok=True)
    FILLRATES.write_text(json.dumps({**presence, "menus": len([p for p in MENU_EXTRACTED.glob("*.json")
                                                                if p.name != "manifest.json"]),
                                     "source": "datasets/menu_corpus/extracted (LLM read of 26 printed lists)"},
                                    indent=2) + "\n")
    mask = freeze_mask(MASK_ID, lab["url"], presence["joint"], seed=SEED)
    REPORT.parent.mkdir(parents=True, exist_ok=True)
    REPORT.write_text(json.dumps(validation(lab, dev), indent=2) + "\n")
    test = ~dev
    return {"labels": out, "mask": {"id": MASK_ID, "sha256": mask["sha256"]},
            "split": {"id": SPLIT_ID, "sha256": manifest["sha256"], "groups": manifest["groups"],
                                     "dev": int(dev.sum()), "test": int(test.sum()),
                                     "largest_group": int(lab["group"].value_counts().iloc[0]),
                                     "groups_straddling": int(lab.groupby("group")["url"].apply(
                                         lambda u: len(set(manifest["rows"][x]["partition"] for x in u)) > 1).sum())},
            "validation": str(REPORT.relative_to(LAB_ROOT)), "raw": str(raw_path("sommbench_wfc", "wfc-test.parquet").relative_to(LAB_ROOT))}


def _visible_grape(lab: pd.DataFrame, raw: pd.DataFrame, condition: str, mask: dict) -> pd.Series:
    first = raw["grapes"].map(lambda g: g[0].strip().lower() if len(g) else None)
    if condition == "C-full":
        return first
    if condition == "C-title":
        return pd.Series([None] * len(lab), index=lab.index)
    return pd.Series([g if mask["rows"][u]["grape"] else None for u, g in zip(lab["url"], first)], index=lab.index)


def baselines(fields: tuple[str, ...] = ("f2", "f3", "f4")) -> dict:
    """Dev-only ladder per field and condition; selects B*_f. F1 waits on its label decision."""
    raw = wfc.load()
    lab = wfc.labels(raw)
    manifest = load_split(SPLIT_ID, _source_sha())
    mask = json.loads((LAB_ROOT / "splits" / f"{MASK_ID}.json").read_text())
    dev = partition_mask(manifest, lab["url"], "dev")
    frame = lab.assign(grape=raw["grapes"].map(lambda g: g[0].strip().lower() if len(g) else None))[dev]
    out = {"split": SPLIT_ID, "split_sha256": manifest["sha256"], "mask": MASK_ID, "mask_sha256": mask["sha256"],
           "partition": "dev", "seed": SEED,
           "note": "Out-of-fold within dev (GroupKFold 5 by producer). 'best' is selected on the same out-of-fold "
                   "predictions, so it is optimistic for the baseline, which is the conservative direction for P8.",
           "fields": {}}
    for f in fields:
        out["fields"][f] = {c: dev_ladder(frame, f, _visible_grape(lab, raw, c, mask)[dev], SEED) for c in CONDITIONS}
    BASELINES.write_text(json.dumps(out, indent=2) + "\n")
    return {f: {c: v["best"] for c, v in out["fields"][f].items()} for f in fields}
