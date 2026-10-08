"""M0 for WFC: derived label files + cards, the frozen producer split, and the dev validation report.

Runs in this order so nothing reads a partition before the split is frozen:
1. derive F1 (v2 Part B term, primary; strict band v1, descriptive) and F2
   (sparkling dosage) from stated sugar, write them under data/processed/ and
   card them as derived from sommbench_wfc;
2. freeze split wfc_producer_v1 (seed 20261002, producer groups, strata from
   wfc.labels, which read the v1 band) or verify that a re-draw reproduces it;
3. on **dev only**, compare the derived labels with Alko's own dryness band and
   write the validation reports the guard requires of a derived test label
   (v1 for the strict band and F2, v2 for the Part B term).

The v2 label file carries every still non-dessert row, as v1 does, with f1
blank where the row is excluded; its row count is structural.

What touches test rows, exactly: wfc.labels() derives labels for every row;
label_files() builds, and run() writes, the three label CSVs with every row's
label, test rows included; run() passes the stratum, built from every row's
f1_v1, to freeze(). validation(), validation_v2() and baselines() select dev
rows before computing any figure. No test row's label, count or figure is
reported, returned or printed: run() returns only file paths, hashes, row
counts of whole files and split sizes.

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
LABEL_VERSION_V2 = "2"
F1_V2_CARD = "wfc_eu_term_still_v2"
PROCESSED = LAB_ROOT / "data" / "processed"
REPORT = LAB_ROOT / "results" / "m0" / f"wfc_label_validation.v{LABEL_VERSION}.json"
REPORT_V2 = LAB_ROOT / "results" / "m0" / f"wfc_label_validation.v{LABEL_VERSION_V2}.json"
FILLRATES = LAB_ROOT / "results" / "m0" / "menu_fillrates.v1.json"
BASELINES = LAB_ROOT / "results" / "m0" / "baselines_dev.v1.json"  # F2-F4 under v1; never rewritten
BASELINES_V2 = LAB_ROOT / "results" / "m0" / "baselines_dev.v2.json"
F2_ALKO_MAP = {"dry": "brut_or_drier", "medium dry": "sweeter", "medium sweet": "sweeter", "sweet": "sweeter"}


def _source_sha() -> str:
    return SOURCES["sommbench_wfc"].files[0].sha256


def _crosstab(a: pd.Series, b: pd.Series) -> dict:
    t = pd.crosstab(a, b)
    return {str(i): {str(j): int(t.loc[i, j]) for j in t.columns} for i in t.index}


def validation(lab: pd.DataFrame, dev: pd.Series) -> dict:
    """The v1 report (strict band and F2). Reads f1_v1, so its bytes do not change with v2."""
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
               "agreement_scored_classes": round(float((f1["f1_v1"] == f1_scored_alko).mean()), 3),
               "crosstab_eu_vs_alko": _crosstab(f1["f1_eu_band"], f1["alko_dryness"]),
               "disagreements_by_sugar_gl": {str(k): int(v) for k, v in off["sugar_gl"].value_counts().sort_index().items()}},
        "f2": {"n_dev_sparkling": int(len(f2)), "n_with_alko_band": int(f2_both.sum()),
               "agreement_declared_map": (round(float((f2["f2"][f2_both] == f2_alko[f2_both]).mean()), 3)
                                          if f2_both.any() else None),
               "crosstab_eu_vs_alko": _crosstab(f2["f2"], f2["alko_dryness"].fillna("(blank)"))},
        "reading": "Agreement measures how Alko's band relates to the EU strict limits on the same stated sugar. "
                   "It is not a pass mark: the EU band is the label; Alko's band is the check.",
    }


def _counts(s: pd.Series) -> dict:
    return {str(k): int(v) for k, v in s.fillna("(excluded)").value_counts().sort_index().items()}


def _variant(rows: pd.DataFrame, **kw) -> dict:
    lab_ = [wfc.f1_v2(x, a, **kw)[0] for x, a in zip(rows["sugar_gl"], rows["alko_dryness"])]
    return _counts(pd.Series(lab_, index=rows.index, dtype=object))


def _ranges(ts: list[float], step: float = 0.05) -> list[list[float]]:
    out: list[list[float]] = []
    for t in ts:
        if out and round(t - out[-1][1], 2) == step:
            out[-1][1] = t
        else:
            out.append([t, t])
    return out


def _competing_fit(rows: pd.DataFrame) -> dict:
    """How well each sugar rule reproduces Alko's scored band, on rows that have one."""
    x, alko = rows["sugar_gl"].to_numpy(float), rows["alko_dryness"].map(wfc.F1_SCORED).to_numpy()
    n = int(len(rows))

    def fit(pred) -> int:
        return int(sum(p == a for p, a in zip(pred, alko)))

    def part_b(ta):
        return ["dry" if s <= 4 or (s <= 9 and ta >= s - 2) else
                "medium dry" if s <= 12 or (s <= 18 and ta >= s - 10) else "sweet+" for s in x]

    tas = [round(0.05 * k, 2) for k in range(0, 401)]  # 0-20 g/l in 0.05 steps
    ta_fit = {t: fit(part_b(t)) for t in tas}
    ta_best = max(ta_fit.values())
    cuts = range(0, 61)
    two = {(c1, c2): fit(["dry" if s <= c1 else "medium dry" if s <= c2 else "sweet+" for s in x])
           for c1 in cuts for c2 in cuts if c1 < c2}
    two_best = max(two.values())
    ties = sorted(k for k, v in two.items() if v == two_best)
    return {
        "n_with_alko_band": n,
        "admissible_set_nearest_floor_3.5": int(sum(a in wfc.eu_still_admissible(s) for s, a in zip(x, alko))),
        "strict_v1": fit(rows["f1_v1"]),
        "best_single_ta_part_b": {"fit": ta_best, "ta_gl_ranges": _ranges([t for t in tas if ta_fit[t] == ta_best]),
                                  "grid": "0-20 g/l, 0.05 steps, stated sugar as exact. A range ending at 20.0 "
                                          "ends at the grid cap, not at a fitted edge; TA above 20 is not searched"},
        "best_two_cut_sugar_rule": {"fit": two_best, "n_tied": len(ties), "first": list(ties[0]),
                                    "last": list(ties[-1]), "rule": "dry if sugar <= c1, medium dry if <= c2, "
                                                                     "sweet+ above; integer cuts 0-60"},
    }


def validation_v2(lab: pd.DataFrame, dev: pd.Series) -> dict:
    """The v2 card's validation report. Every figure is computed on dev rows only."""
    d = lab[dev & lab["f1_v1"].notna()]
    wr = d[d["type"].isin(["white", "rose"])]
    banded = d[d["alko_dryness"].map(wfc.F1_SCORED).notna()]
    x = wr["sugar_gl"]
    window = wr[x.between(8, 10) | x.between(13, 20)].sort_values(["sugar_gl", "url"])
    return {
        "split": SPLIT_ID, "partition": "dev", "label_version": LABEL_VERSION_V2, "card": F1_V2_CARD,
        "rule": "admissible set from stated integer sugar (nearest rounding, total acidity >= "
                f"{wfc.TA_FLOOR_GL} g/l, Reg. (EU) 1308/2013 Annex VII Part II 1(d)); a singleton is the label; "
                "a two-class set takes Alko's band if it lies in the set; otherwise excluded",
        "n_dev_still": int(len(d)),
        "basis_by_type": _crosstab(d["f1_basis"], d["type"]),
        "classes_kept": _counts(d["f1"].dropna()),
        "n_excluded": int(d["f1"].isna().sum()),
        "classes_kept_by_type": _crosstab(d["f1"].dropna(), d["type"][d["f1"].notna()]),
        "window_rows_white_rose": [
            {"title": r.title, "sugar_gl": float(r.sugar_gl), "alko_dryness": None if pd.isna(r.alko_dryness)
             else r.alko_dryness, "alko_acidity": None if pd.isna(r.alko_acidity) else r.alko_acidity,
             "f1_admissible": r.f1_admissible, "f1": None if pd.isna(r.f1) else r.f1, "f1_basis": r.f1_basis}
            for r in window.itertuples()],
        "competing_fit": {"white_rose": _competing_fit(banded[banded["type"].isin(["white", "rose"])]),
                          "all_still": _competing_fit(banded)},
        "strict_v1_vs_v2": _crosstab(d["f1_v1"], d["f1"].fillna("(excluded)")),
        "count_tables": {
            "v2": _counts(d["f1"]),
            "sugar_identified_only": _counts(d["f1_sugar_only"]),
            "no_floor": _variant(d, ta_floor=0.0),
            "truncation_rounding": _variant(d, rounding="truncate"),
            "alko_kept_on_conflict": _variant(d, alko_on_conflict=True),
            "alko_only_white_rose": _counts(wr["alko_dryness"].map(wfc.F1_SCORED)),
        },
        "reading": "Counts, crosstabs and fits on dev rows only. The test partition's class and basis counts are "
                   "unknown until test open and are computed once by the frozen script.",
    }


def label_files(lab: pd.DataFrame) -> dict:
    """card id -> (frame, title, how, validation report). v1 bytes must not change (its sha is in the registry)."""
    still = lab[lab["f1_v1"].notna()]
    return {
        "wfc_eu_band_still_v1": (still[["url", "sugar_gl", "f1_eu_band", "f1_v1"]].rename(columns={"f1_v1": "f1"}),
                                 "SommBench WFC still wines: EU 2019/33 Annex III Part B band from stated sugar",
                                 "Strict limits (dry <= 4, medium dry <= 12, medium sweet <= 45, sweet above); the "
                                 "acidity extensions cannot apply because WFC has no total acidity. Scoring merges "
                                 "medium sweet with sweet. Dessert/fortified excluded.", REPORT),
        F1_V2_CARD: (still[["url", "sugar_gl", "f1_admissible", "f1_basis", "f1"]],
                     "SommBench WFC still wines: EU 2019/33 Annex III Part B term, set-identified from stated sugar "
                     "and resolved by Alko's band",
                     "Lineage: derived:threshold-from sommbench_wfc.sugar + real:expert sommbench_wfc.alko_dryness. "
                     "Admissible set from stated integer sugar under nearest rounding and the total-acidity floor "
                     f"of {wfc.TA_FLOOR_GL} g/l (Regulation (EU) 1308/2013 Annex VII Part II 1(d)): <=5 {{D}}, "
                     "6-9 {D,MD}, 10-13 {MD}, 14-18 {MD,S+}, >=19 {S+}. A singleton is the label (basis sugar, or "
                     "sugar_override when Alko disagrees); a two-class set takes Alko's band if it lies in the "
                     "set (basis alko); otherwise f1 is blank (excluded_unidentified, excluded_alko_outside). "
                     "Every still non-dessert row is listed, so n_records is structural. Classes: dry, medium "
                     "dry, sweet+ (medium sweet and sweet merged).", REPORT_V2),
        "wfc_eu_dosage_sparkling_v1": (lab[lab["f2"].notna()][["url", "sugar_gl", "f2"]],
                                       "SommBench WFC sparkling wines: EU 2019/33 Annex III Part A dosage, brut or drier vs sweeter",
                                       "brut_or_drier = sugar < 12 g/l (brut nature, extra brut, brut); sweeter = "
                                       "extra dry and above.", REPORT),
    }


def run() -> dict:
    lab = wfc.labels(wfc.load())
    PROCESSED.mkdir(parents=True, exist_ok=True)
    out = {}
    for cid, (frame, title, how, report) in label_files(lab).items():
        path = PROCESSED / f"{cid}.csv"
        frame.to_csv(path, index=False)
        out[cid] = {"rows": int(len(frame)), "path": str(path.relative_to(LAB_ROOT))}
        v2 = cid == F1_V2_CARD
        upsert(DatasetCard(
            dataset_id=cid, title=title, origin="derived", generator="transformation",
            source="python -m flavorlab m0-wfc (flavorlab/wfc.py thresholds, checked against Regulation (EU) "
                   "2019/33 Annex III as adopted, legislation.gov.uk/eur/2019/33/annex/III/adopted, 2026-10-02"
                   + ("; acidity floor from Regulation (EU) 1308/2013 Annex VII Part II 1(d); "
                      "docs/evidence/design/F1-LABEL-DECISION.md, 2026-10-03)" if v2 else ")"),
            licence="inherits CC BY-NC 4.0 from sommbench_wfc", licence_class="non_commercial",
            version=f"labels-v{LABEL_VERSION_V2 if v2 else LABEL_VERSION}", n_records=int(len(frame)),
            sha256=sha256_of(path), parents=["sommbench_wfc"], validation=str(report.relative_to(LAB_ROOT)),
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
    REPORT_V2.write_text(json.dumps(validation_v2(lab, dev), indent=2, ensure_ascii=False) + "\n")
    test = ~dev
    return {"labels": out, "mask": {"id": MASK_ID, "sha256": mask["sha256"]},
            "split": {"id": SPLIT_ID, "sha256": manifest["sha256"], "groups": manifest["groups"],
                                     "dev": int(dev.sum()), "test": int(test.sum()),
                                     "largest_group": int(lab["group"].value_counts().iloc[0]),
                                     "groups_straddling": int(lab.groupby("group")["url"].apply(
                                         lambda u: len(set(manifest["rows"][x]["partition"] for x in u)) > 1).sum())},
            "validation": [str(REPORT.relative_to(LAB_ROOT)), str(REPORT_V2.relative_to(LAB_ROOT))], "raw": str(raw_path("sommbench_wfc", "wfc-test.parquet").relative_to(LAB_ROOT))}


def _visible_grape(lab: pd.DataFrame, raw: pd.DataFrame, condition: str, mask: dict) -> pd.Series:
    first = raw["grapes"].map(lambda g: g[0].strip().lower() if len(g) else None)
    if condition == "C-full":
        return first
    if condition == "C-title":
        return pd.Series([None] * len(lab), index=lab.index)
    return pd.Series([g if mask["rows"][u]["grape"] else None for u, g in zip(lab["url"], first)], index=lab.index)


def baselines(fields: tuple[str, ...] = ("f1", "f2", "f3", "f4"), path=BASELINES_V2) -> dict:
    """Dev-only ladder per field and condition; selects B*_f. F1 is the v2 label and adds L-title.

    Writes baselines_dev.v2.json; baselines_dev.v1.json (F2-F4 before the F1
    ruling) is never rewritten.
    """
    if path == BASELINES:
        raise ValueError(f"{BASELINES.name} is frozen; write the v2 file")
    raw = wfc.load()
    lab = wfc.labels(raw)
    manifest = load_split(SPLIT_ID, _source_sha())
    mask = json.loads((LAB_ROOT / "splits" / f"{MASK_ID}.json").read_text())
    dev = partition_mask(manifest, lab["url"], "dev")
    frame = lab.assign(grape=raw["grapes"].map(lambda g: g[0].strip().lower() if len(g) else None))[dev]
    out = {"split": SPLIT_ID, "split_sha256": manifest["sha256"], "mask": MASK_ID, "mask_sha256": mask["sha256"],
           "partition": "dev", "seed": SEED, "f1_label": F1_V2_CARD,
           "note": "Out-of-fold within dev (GroupKFold 5 by producer). 'best' is selected on the same out-of-fold "
                   "predictions, so it is optimistic for the baseline, which is the conservative direction for P8. "
                   "F1 rows are dev rows with a v2 label (excluded rows dropped); F1 alone adds L-title.",
           "fields": {}}
    for f in fields:
        out["fields"][f] = {c: dev_ladder(frame, f, _visible_grape(lab, raw, c, mask)[dev], SEED,
                                          titles=frame["title"] if f == "f1" else None) for c in CONDITIONS}
    path.write_text(json.dumps(out, indent=2, ensure_ascii=False) + "\n")
    return {f: {c: v["best"] for c, v in out["fields"][f].items()} for f in fields}
