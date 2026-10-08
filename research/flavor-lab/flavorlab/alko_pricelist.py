"""Alko's archived price list: lab acidity for the F1 "with it" arm (ADR 0263 ruling 23).

Two Wayback copies of `alkon-hinnasto-tekstitiedostona.xlsx` (2021-12-19 and
2022-10-01), downloaded 2026-10-03 at the founder's word into the gitignored
`data/raw/alko_pricelist_wayback/`. Alko's terms allow private use only and grant
no licence, so the card is `no_grant` and the use is eval-only, dev-only until
the frozen script opens test.

Read with the standard library: an xlsx is a zip of XML, and the lab adds no
dependency to read two files.

Two arms (ruling 23). "Without it" is v2 (`wfc_eu_term_still_v2`), unchanged. "With
it" is v2 with one override: where a price-list row matches the WFC wine's product
number and vintage, states acidity, and states the same sugar as WFC, and Reg. (EU)
2019/33 Annex III Part B gives one scored class on that row's sugar and acidity, that
class is the label.

- The sugar check is there because the same number and vintage often carry a
  different sugar (a re-analysis or another lot), and a term computed on another
  analysis would label a different measurement.
- "One scored class" is over the rounding interval. The price list states sugar as a
  whole number (1 of 16,083 stated values has a fraction, 0.54 g/l on product 478917;
  measured 2026-10-03) and acidity to 0.1 g/l, so a stated 9 g/l is any of [8.5, 9.5)
  under nearest rounding, the same assumption v2 makes [ALKO-MEASUREMENT.md:91]. A
  stated 9 g/l can therefore never be certainly dry. Where the interval allows two
  classes the row keeps v2.
- A blank sugar means "none or <1 g/l" [ALKO-MEASUREMENT.md:29]. It is read as that
  interval, [0, 1), never as 0: it states WFC's sugar when WFC says 0 or 1, and Part B
  runs on the interval (every sugar under 4 g/l is dry whatever the acidity).
"""

from __future__ import annotations

import json
import re
import zipfile
import xml.etree.ElementTree as ET
from pathlib import Path

import pandas as pd

from .provenance import LAB_ROOT
from .splits import load_split, partition_mask
from .wfc import F1_SCORED, STILL_TYPES

RAW_DIR = LAB_ROOT / "data" / "raw" / "alko_pricelist_wayback"
SNAPSHOTS = {  # Wayback timestamp -> sha256 of the bytes saved 2026-10-03
    "20211219215146": "e9c8d3a4a904b1d6de20ec8a4b7557a91459423b7bb0b37c28c4223ad1067383",
    "20221001133854": "c936130445329c9c9ce832666321cf488e1d057e0ea06297036661b18804a7cc",
}
COLUMNS = {"Numero": "product_no", "Nimi": "name", "Tyyppi": "pl_type", "Vuosikerta": "vintage",
           "Alkoholi-%": "abv", "Hapot g/l": "ta_gl", "Sokeri g/l": "sugar_gl_pl"}
REPORT = LAB_ROOT / "results" / "m0" / "alko_acidity_check.v1.json"
BLANK_SUGAR = 0.5  # "none or <1 g/l" = [0, 1): centre 0.5 with part_b_scored's 1 g/l step
_NS = {"m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
_COL = re.compile(r"[A-Z]+")


def _col_index(ref: str) -> int:
    n = 0
    for ch in _COL.match(ref).group(0):
        n = n * 26 + (ord(ch) - 64)
    return n - 1


def read_xlsx(path: Path) -> pd.DataFrame:
    """The first sheet as a frame, header on the row that starts with 'Numero'.

    Cells are placed by their reference (r="W5"), because an xlsx omits empty cells.
    """
    z = zipfile.ZipFile(path)
    strings = ["".join(t.text or "" for t in si.iter(f"{{{_NS['m']}}}t"))
               for si in ET.fromstring(z.read("xl/sharedStrings.xml")).findall("m:si", _NS)]
    sheet = ET.fromstring(z.read("xl/worksheets/sheet1.xml"))
    rows = []
    for r in sheet.find("m:sheetData", _NS).findall("m:row", _NS):
        cells = {}
        for c in r.findall("m:c", _NS):
            v = c.find("m:v", _NS)
            if v is None:
                t = c.find("m:is/m:t", _NS)
                val = t.text if t is not None else None
            else:
                val = strings[int(v.text)] if c.get("t") == "s" else v.text
            cells[_col_index(c.get("r"))] = val
        rows.append([cells.get(i) for i in range(max(cells) + 1)] if cells else [])
    head = next(i for i, r in enumerate(rows) if r and r[0] == "Numero")
    cols = rows[head]
    body = [r + [None] * (len(cols) - len(r)) for r in rows[head + 1:] if r]
    return pd.DataFrame([r[:len(cols)] for r in body], columns=cols)


def _num(s: pd.Series) -> pd.Series:
    """Strict: both pinned files store these columns as numbers (0 text values, measured 2026-10-03)."""
    return pd.to_numeric(s, errors="raise")


def load_snapshots() -> pd.DataFrame:
    """Both snapshots, tagged by timestamp; sha-checked so a changed file fails loudly."""
    from .provenance import sha256_of
    out = []
    for ts, sha in SNAPSHOTS.items():
        p = RAW_DIR / f"alkon-hinnasto-{ts}.xlsx"
        got = sha256_of(p)
        if got != sha:
            raise ValueError(f"{p.name}: sha256 {got} is not the pinned {sha}")
        d = read_xlsx(p)[list(COLUMNS)].rename(columns=COLUMNS)
        d["snapshot"] = ts
        out.append(d)
    d = pd.concat(out, ignore_index=True)
    for c in ("abv", "ta_gl", "sugar_gl_pl"):
        d[c] = _num(d[c])
    d["product_no"] = d["product_no"].astype("string").str.strip()
    d["vintage"] = pd.to_numeric(d["vintage"], errors="coerce").astype("Int64")
    return d


def part_b(sugar: float, ta: float) -> str | None:
    """Annex III Part B on sugar and total acidity (tartaric, g/l) as stated."""
    if sugar != sugar or ta != ta:
        return None
    if sugar <= 4 or (sugar <= 9 and ta >= sugar - 2):
        return "dry"
    if sugar <= 12 or (sugar <= 18 and ta >= sugar - 10):
        return "medium dry"
    return "medium sweet" if sugar <= 45 else "sweet"


TERMS = ("dry", "medium dry", "medium sweet", "sweet")


def part_b_scored(sugar: float, ta: float, sugar_step: float = 1.0, ta_step: float = 0.1) -> frozenset | None:
    """The scored F1 classes Part B allows for values published rounded to the nearest step.

    Part B is monotone (more acidity never sweeter, more sugar never drier; tested), so the
    driest reading is (lowest sugar, highest acidity), the sweetest the opposite, and every
    term between them is reachable.
    """
    if sugar != sugar or ta != ta:
        return None
    def top(v, step):  # the interval is half-open: [v - step/2, v + step/2)
        return v + step / 2 - 1e-9 if step else v

    driest = part_b(max(0.0, sugar - sugar_step / 2), top(ta, ta_step))
    sweetest = part_b(top(sugar, sugar_step), max(0.0, ta - ta_step / 2))
    return frozenset(F1_SCORED[t] for t in TERMS[TERMS.index(driest):TERMS.index(sweetest) + 1])


def product_no(url: str) -> str | None:
    m = re.search(r"/products/(\d+)/", url)
    return m.group(1) if m else None


def url_vintage(url: str) -> int | None:
    m = re.search(r"-((?:19|20)\d{2})/?$", url)
    return int(m.group(1)) if m else None


def join(still: pd.DataFrame, pl: pd.DataFrame) -> pd.DataFrame:
    """One row per WFC wine: the price-list row whose number and vintage match, latest snapshot first.

    `pb_classes` is the set Part B allows on the matched row; `f1_with_any` is its class when
    there is one, whatever the sugar; `f1_with` keeps that only where the price list also
    states WFC's sugar, and otherwise carries v2's label (the arm).
    """
    w = still.assign(product_no=still["url"].map(product_no), vintage=still["url"].map(url_vintage))
    w["vintage"] = w["vintage"].astype("Int64")
    cand = pl.sort_values("snapshot", ascending=False).drop_duplicates(["product_no", "vintage"])
    m = w.merge(cand[["product_no", "vintage", "snapshot", "ta_gl", "sugar_gl_pl", "pl_type"]],
                on=["product_no", "vintage"], how="left", validate="many_to_one")
    by_no = set(pl["product_no"])
    hit = m["snapshot"].notna()
    m["match"] = "number+vintage"
    m.loc[~hit, "match"] = m.loc[~hit, "product_no"].map(
        lambda n: "number only (other vintage)" if n in by_no else "none")
    blank = m["sugar_gl_pl"].isna()
    stated = ~blank & (m["sugar_gl_pl"].round() == m["sugar_gl"])
    m["sugar_consistent"] = hit & (stated | (blank & m["sugar_gl"].isin([0, 1])))
    sugar = m["sugar_gl_pl"].mask(blank, BLANK_SUGAR)
    m["pb_classes"] = [part_b_scored(x, t) for x, t in zip(sugar, m["ta_gl"])]  # None without a matched acidity
    m["f1_with_any"] = [next(iter(c)) if c and len(c) == 1 else None for c in m["pb_classes"]]
    m["override"] = m["f1_with_any"].notna() & m["sugar_consistent"]
    m["f1_with"] = m["f1_with_any"].where(m["override"], m["f1"])
    return m


def dev_only(still: pd.DataFrame, manifest: dict) -> pd.DataFrame:
    """Refuse any row outside dev: the price list is joined to test only by the frozen script."""
    dev = partition_mask(manifest, still["url"], "dev")
    if not dev.all():
        raise ValueError(f"{int((~dev).sum())} rows are not in the dev partition of {manifest['split_id']}")
    return still


def _arm(m: pd.DataFrame, col: str) -> dict:
    lab = m[col].dropna()
    return {"n_labelled": int(len(lab)), "classes": {k: int(v) for k, v in lab.value_counts().sort_index().items()}}


def check(dev_still: pd.DataFrame, manifest: dict) -> dict:
    """Dev-only report comparing the two arms; refuses non-dev rows."""
    m = join(dev_only(dev_still, manifest), load_snapshots())
    win = m["f1_admissible"].fillna("").str.contains(r"\|")
    ta = m["pb_classes"].notna()
    one = m["f1_with_any"].notna()
    both = one & m["f1"].notna()

    def agree(mask):
        return {"n": int(mask.sum()), "agree": int((m.loc[mask, "f1_with_any"] == m.loc[mask, "f1"]).sum())}

    def band_inside(mask):
        mask = mask & win & ta & m["alko_dryness"].notna()
        inside = [F1_SCORED[b] in c for b, c in zip(m.loc[mask, "alko_dryness"], m.loc[mask, "pb_classes"])]
        return {"n": int(mask.sum()), "inside": int(sum(inside))}

    changed = m["override"] & m["f1"].notna() & (m["f1_with"] != m["f1"])
    added = m["override"] & m["f1"].isna()
    counts = lambda x: {k: int(v) for k, v in x.value_counts().sort_index().items()}  # noqa: E731
    return {
        "card": "alko_pricelist_wayback_v1", "split": manifest["split_id"], "partition": "dev",
        "snapshots": sorted(SNAPSHOTS), "n_dev_still": int(len(m)),
        "match": counts(m["match"]),
        "acidity_on_match": int(ta.sum()),
        "one_class_on_match": int(one.sum()),
        "sugar_consistent_with_acidity": int((m["sugar_consistent"] & ta).sum()),
        "arm_without_v2": _arm(m, "f1"),
        "arm_with": {**_arm(m, "f1_with"), "overridden": int(m["override"].sum()),
                     "changed_from_v2": int(changed.sum()), "changed": counts(m.loc[changed, "f1"] + " -> " + m.loc[changed, "f1_with"]),
                     "added_where_v2_excluded": int(added.sum()), "added_classes": counts(m.loc[added, "f1_with"])},
        "sensitivity_any_sugar": {
            "with_vs_v2": agree(both), "two_class_windows": agree(both & win), "singletons": agree(both & ~win),
            "where_v2_excluded": counts(m.loc[one & m["f1"].isna(), "f1_with_any"])},
        "alko_band_inside_its_own_part_b_set_in_windows": {
            "any_sugar": band_inside(pd.Series(True, index=m.index)), "sugar_consistent": band_inside(m["sugar_consistent"])},
        "reading": ("Dev rows only. 'with' is v2 with Part B's class substituted where the price list matches product "
                    "number and vintage, states acidity and WFC's sugar, and the rounding interval (sugar +/-0.5, "
                    "acidity +/-0.05, nearest rounding assumed) allows one scored class; 'sensitivity_any_sugar' "
                    "drops the sugar check. Hapot g/l is read as total acidity as tartaric [inferred, "
                    "ALKO-MEASUREMENT.md:30]. Snapshots are 2021-12 and 2022-10; later vintages cannot match."),
    }


BASELINES_WITH = LAB_ROOT / "results" / "m0" / "baselines_dev_alko_with.v1.json"


def baselines_with(path: Path = BASELINES_WITH) -> dict:
    """B*_F1 refit on the "with it" arm's dev labels, by m0's own ladder and conditions (ruling 23).

    The frame is m0.baselines' F1 frame with `f1` swapped for the arm's label; every
    other input is m0's, so the two files differ only in the label.
    """
    from . import m0, wfc
    from .baselines import dev_ladder
    from .conditions import CONDITIONS
    raw = wfc.load()
    lab = wfc.labels(raw)
    manifest = load_split(m0.SPLIT_ID, m0._source_sha())
    mask = json.loads((LAB_ROOT / "splits" / f"{m0.MASK_ID}.json").read_text())
    dev = partition_mask(manifest, lab["url"], "dev")
    frame = lab.assign(grape=raw["grapes"].map(lambda g: g[0].strip().lower() if len(g) else None))[dev]
    still = frame[frame["type"].isin(STILL_TYPES)]
    arm = join(dev_only(still, manifest), load_snapshots()).set_index(still.index)["f1_with"]
    frame = frame.assign(f1=arm.reindex(frame.index).where(lambda x: x.notna(), None))
    out = {"split": m0.SPLIT_ID, "split_sha256": manifest["sha256"], "mask": m0.MASK_ID, "mask_sha256": mask["sha256"],
           "partition": "dev", "seed": m0.SEED, "f1_label": "wfc_eu_term_still_v2 + alko_pricelist_wayback_v1 (ruling 23)",
           "n_labelled": int(frame["f1"].notna().sum()),
           "note": "Same ladder, folds, seed and conditions as baselines_dev.v2.json; only the F1 label differs.",
           "fields": {"f1": {c: dev_ladder(frame, "f1", m0._visible_grape(lab, raw, c, mask)[dev], m0.SEED,
                                           titles=frame["title"]) for c in CONDITIONS}}}
    path.write_text(json.dumps(out, indent=2, ensure_ascii=False) + "\n")
    return {c: v["best"] for c, v in out["fields"]["f1"].items()}


def write_report(dev_still: pd.DataFrame, manifest: dict, path: Path = REPORT) -> dict:
    rep = check(dev_still, manifest)
    path.write_text(json.dumps(rep, indent=1, ensure_ascii=False) + "\n")
    return rep


def run() -> dict:
    """`python -m flavorlab m0-alko`: the dev report and the arm's baseline, both dev-only."""
    from . import m0, wfc
    manifest = load_split(m0.SPLIT_ID, m0._source_sha())
    raw = wfc.load()
    lab = wfc.labels(raw[partition_mask(manifest, raw["url"], "dev")].copy())
    rep = write_report(lab[lab["type"].isin(STILL_TYPES)], manifest)
    return {"report": str(REPORT.relative_to(LAB_ROOT)), "arm_with": rep["arm_with"],
            "baseline_f1_with": baselines_with()}


__all__ = ["read_xlsx", "load_snapshots", "part_b", "part_b_scored", "join", "dev_only", "check", "write_report", "baselines_with", "run", "STILL_TYPES"]
