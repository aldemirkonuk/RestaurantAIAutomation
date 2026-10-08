"""The Alko price-list arm: Part B, the xlsx reader, the sha pin, the match rule and the dev-only refusal."""

import itertools
import zipfile

import numpy as np
import pandas as pd
import pytest

from flavorlab import alko_pricelist as ap

ORDER = {"dry": 0, "medium dry": 1, "medium sweet": 2, "sweet": 3}


# --- Annex III Part B -------------------------------------------------------------------

@pytest.mark.parametrize("sugar,ta,term", [
    # Alko's own worked examples [ALKO-MEASUREMENT.md:31]
    (7, 6, "dry"), (7, 4, "medium dry"), (17, 8, "medium dry"), (17, 6, "medium sweet"),
    # every edge of the rule
    (4, 0, "dry"), (4.1, 0, "medium dry"), (9, 7, "dry"), (9, 6.9, "medium dry"), (9.1, 99, "medium dry"),
    (12, 0, "medium dry"), (12.1, 2.1, "medium dry"), (12.1, 2.0, "medium sweet"), (18, 8, "medium dry"),
    (18.1, 99, "medium sweet"), (45, 0, "medium sweet"), (45.1, 0, "sweet")])
def test_part_b_terms_and_edges(sugar, ta, term):
    assert ap.part_b(sugar, ta) == term


def test_part_b_is_monotone_over_a_grid():
    """More acidity never makes a wine sweeter; more sugar never makes it drier."""
    sugars, tas = [i / 2 for i in range(121)], [i / 10 for i in range(151)]
    k = [[ORDER[ap.part_b(s, t)] for t in tas] for s in sugars]
    for i, j in itertools.product(range(len(sugars)), range(len(tas))):
        if j + 1 < len(tas):
            assert k[i][j + 1] <= k[i][j], (sugars[i], tas[j])
        if i + 1 < len(sugars):
            assert k[i + 1][j] >= k[i][j], (sugars[i], tas[j])
    assert {v for row in k for v in row} == set(ORDER.values())  # the grid reaches all four terms


def test_part_b_refuses_a_missing_value():
    assert ap.part_b(float("nan"), 5) is None and ap.part_b(5, float("nan")) is None
    assert ap.part_b_scored(float("nan"), 5) is None and ap.part_b_scored(5, float("nan")) is None


D, MD, S = "dry", "medium dry", "sweet+"


@pytest.mark.parametrize("sugar,ta,classes", [
    (9, 6.4, {MD}),        # dry needs sugar <= 8.4, below a stated 9's interval [8.5, 9.5)
    (9, 6.8, {D, MD}),     # dry if sugar <= 8.8: inside the interval, so unknown
    (9, 99, {D, MD}),      # a stated 9 is never certainly dry: 9.4 is over 9
    (8, 7, {D}), (6, 5.1, {D}), (14, 5.4, {MD}),
    (7, 5.5, {D, MD}),     # dry needs 5.5 at 7.5 g/l; a stated 5.5 may be 5.45
    (18, 8.6, {MD, S}),    # 18.4 is over 18
    (17, 6, {S}),          # medium sweet; scored sweet+
    (45, 0, {S}),          # medium sweet or sweet, both sweet+
    (4, 0, {D, MD}),       # 4.4 with no acidity is medium dry
    (0.54, 5.3, {D})])
def test_part_b_scored_spans_the_rounding_interval(sugar, ta, classes):
    assert ap.part_b_scored(sugar, ta) == classes


def test_part_b_scored_with_no_rounding_is_part_b():
    for s, t in itertools.product([0, 4, 7, 9, 12, 13, 17, 18, 30, 46], [0, 4, 6, 7, 8, 12]):
        assert ap.part_b_scored(s, t, sugar_step=0, ta_step=0) == {ap.F1_SCORED[ap.part_b(s, t)]}


# --- reading the xlsx -------------------------------------------------------------------

NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"'


def _xlsx(path, rows_xml, strings):
    sst = "".join(f"<si><t>{s}</t></si>" for s in strings)
    with zipfile.ZipFile(path, "w") as z:
        z.writestr("xl/sharedStrings.xml", f"<sst {NS}>{sst}</sst>")
        z.writestr("xl/worksheets/sheet1.xml", f"<worksheet {NS}><sheetData>{rows_xml}</sheetData></worksheet>")


def test_read_xlsx_places_cells_by_reference(tmp_path):
    p = tmp_path / "t.xlsx"
    _xlsx(p, '<row r="1"><c r="A1" t="s"><v>0</v></c></row>'
             '<row r="3"><c r="A3" t="s"><v>1</v></c><c r="B3" t="s"><v>2</v></c><c r="C3" t="s"><v>3</v></c></row>'
             '<row r="4"><c r="A4" t="s"><v>4</v></c><c r="C4"><v>6.5</v></c></row>'
             '<row r="5"><c r="A5" t="inlineStr"><is><t>x</t></is></c><c r="B5"><v>2</v></c></row>',
          ["Alkon hinnasto", "Numero", "Nimi", "Hapot g/l", "008621"])
    d = ap.read_xlsx(p)
    assert list(d.columns) == ["Numero", "Nimi", "Hapot g/l"]
    assert d.loc[0, "Numero"] == "008621" and pd.isna(d.loc[0, "Nimi"])  # B4 is absent...
    assert d.loc[0, "Hapot g/l"] == "6.5"                                  # ...so C4 must not slide left
    assert d.loc[1, "Numero"] == "x" and d.loc[1, "Nimi"] == "2" and pd.isna(d.loc[1, "Hapot g/l"])


def test_load_snapshots_fails_on_a_changed_file(tmp_path, monkeypatch):
    ts = "20990101000000"
    (tmp_path / f"alkon-hinnasto-{ts}.xlsx").write_bytes(b"not the file")
    monkeypatch.setattr(ap, "RAW_DIR", tmp_path)
    monkeypatch.setattr(ap, "SNAPSHOTS", {ts: "0" * 64})
    with pytest.raises(ValueError, match="is not the pinned"):
        ap.load_snapshots()


def test_a_text_number_fails_loudly():
    assert ap._num(pd.Series(["6.5", None])).iloc[0] == 6.5
    with pytest.raises(ValueError):
        ap._num(pd.Series(["6,5"]))


@pytest.mark.skipif(not all((ap.RAW_DIR / f"alkon-hinnasto-{t}.xlsx").exists() for t in ap.SNAPSHOTS),
                    reason="the Wayback copies are gitignored raw data")
def test_the_two_snapshots_read_as_measured():
    pl = ap.load_snapshots()
    g = pl.groupby("snapshot").agg(n=("product_no", "size"), ta=("ta_gl", "count"))
    assert g.loc["20211219215146"].tolist() == [11618, 7812]
    assert g.loc["20221001133854"].tolist() == [11551, 7744]
    assert (pl["product_no"].str.len() == 6).all()  # leading zeros survive
    s = pl["sugar_gl_pl"].dropna()
    frac = pl.loc[s[s % 1 != 0].index]                  # sugar is published whole, bar one row
    assert len(s) == 16083 and frac[["product_no", "sugar_gl_pl"]].values.tolist() == [["478917", 0.54]]


# --- URL keys ---------------------------------------------------------------------------

def test_url_keys():
    u = "https://www.alko.fi/en/products/933587/Aroma-de-Coraz-n-Tinto-2021/"
    assert ap.product_no(u) == "933587" and ap.url_vintage(u) == 2021
    nv = "https://www.alko.fi/en/products/008621/Laurent-Perrier-La-Cuv-e-Champagne-Brut/"
    assert ap.product_no(nv) == "008621" and ap.url_vintage(nv) is None


# --- the match rule and the arm ---------------------------------------------------------

def _url(no, year):
    return f"https://www.alko.fi/en/products/{no}/W-{year}/"


def test_join_overrides_only_on_a_consistent_match():
    still = pd.DataFrame({
        "url": [_url("000001", 2020), _url("000002", 2020), _url("000003", 2020), _url("000004", 2020),
                _url("000005", 2020), _url("000006", 2020), _url("000007", 2020), _url("000008", 2020),
                _url("000009", 2020), _url("000010", 2020), _url("000011", 2020)],
        "sugar_gl": [7, 7, 0, 7, 7, 17, 1, 9, 9, 1, 2],
        "f1": ["medium dry", "medium dry", "dry", None, "medium dry", None, "dry", "dry", "dry", "dry", "dry"],
    })
    pl = pd.DataFrame({
        "product_no": ["000001", "000002", "000003", "000004", "000005", "000006", "000006", "000007",
                       "000008", "000009", "000010", "000011"],
        "vintage": pd.array([2020, 2020, 2020, 2019, 2020, 2020, 2020, 2020, 2020, 2020, 2020, 2020], dtype="Int64"),
        "snapshot": ["20221001133854"] * 6 + ["20211219215146"] + ["20221001133854"] * 5,
        "ta_gl": [6.0, 7.0, 5.0, 6.0, np.nan, 8.0, 6.0, 5.3, 6.8, 6.4, 5.0, 5.0],
        "sugar_gl_pl": [7.0, 8.0, np.nan, 7.0, 7.0, 17.0, 17.0, 0.54, 9.0, 9.0, np.nan, np.nan],
        "pl_type": ["valkoviinit"] * 12,
    })
    m = ap.join(still, pl).set_index(still["url"].str.extract(r"/(\d{6})/")[0])
    assert m.loc["000001", "f1_with"] == "dry" and m.loc["000001", "override"]          # 7 + 6 = dry
    assert m.loc["000002", "f1_with"] == "medium dry" and not m.loc["000002", "override"]  # other sugar: keep v2
    assert m.loc["000002", "f1_with_any"] == "dry"                                       # ...but the sensitivity sees it
    assert m.loc["000003", "override"] and m.loc["000003", "f1_with"] == "dry"           # blank sugar = <1 g/l
    assert m.loc["000004", "match"] == "number only (other vintage)" and pd.isna(m.loc["000004", "f1_with"])
    assert not m.loc["000005", "override"] and m.loc["000005", "f1_with"] == "medium dry"  # no acidity: keep v2
    assert m.loc["000006", "snapshot"] == "20221001133854"                               # latest snapshot wins
    assert m.loc["000006", "f1_with"] == "medium dry"                                    # 17 + 8, not 17 + 6
    assert m.loc["000007", "override"]                                                   # 0.54 g/l states WFC's 1
    assert not m.loc["000008", "override"] and m.loc["000008", "f1_with"] == "dry"       # 9 + 6.8: two classes, keep v2
    assert pd.isna(m.loc["000008", "f1_with_any"])
    assert m.loc["000009", "override"] and m.loc["000009", "f1_with"] == "medium dry"   # 9 + 6.4: certainly medium dry
    assert m.loc["000010", "override"]                                                   # <1 g/l states WFC's 1
    assert not m.loc["000011", "sugar_consistent"]                                       # ...but not WFC's 2
    assert m.loc["000003", "pb_classes"] == {"dry"}


def test_join_reports_an_unknown_number():
    still = pd.DataFrame({"url": [_url("999999", 2020)], "sugar_gl": [1], "f1": ["dry"]})
    pl = pd.DataFrame({"product_no": ["000001"], "vintage": pd.array([2020], dtype="Int64"),
                       "snapshot": ["20221001133854"], "ta_gl": [5.0], "sugar_gl_pl": [1.0], "pl_type": ["x"]})
    m = ap.join(still, pl)
    assert m.loc[0, "match"] == "none" and m.loc[0, "f1_with"] == "dry"


# --- dev only ---------------------------------------------------------------------------

MANIFEST = {"split_id": "stub", "rows": {"a": {"partition": "dev"}, "b": {"partition": "test"}}}


def test_dev_only_refuses_a_test_row():
    with pytest.raises(ValueError, match="not in the dev partition"):
        ap.dev_only(pd.DataFrame({"url": ["a", "b"]}), MANIFEST)


def test_dev_only_passes_dev_rows():
    d = pd.DataFrame({"url": ["a"]})
    assert ap.dev_only(d, MANIFEST) is d


def test_check_refuses_before_reading_the_price_list(monkeypatch):
    monkeypatch.setattr(ap, "load_snapshots", lambda: pytest.fail("read the price list before refusing"))
    with pytest.raises(ValueError, match="not in the dev partition"):
        ap.check(pd.DataFrame({"url": ["b"]}), MANIFEST)


@pytest.mark.skipif(not all((ap.RAW_DIR / f"alkon-hinnasto-{t}.xlsx").exists() for t in ap.SNAPSHOTS),
                    reason="the Wayback copies are gitignored raw data")
def test_baselines_with_differs_from_v2_only_in_the_label(tmp_path, monkeypatch):
    """Fed v2's own labels, the arm's baseline code must reproduce baselines_dev.v2.json's F1 exactly."""
    import json
    from flavorlab.provenance import LAB_ROOT
    real = ap.join
    monkeypatch.setattr(ap, "join", lambda st, pl: real(st, pl).assign(f1_with=lambda m: m["f1"]))
    got = ap.baselines_with(path=tmp_path / "b.json")
    v2 = json.loads((LAB_ROOT / "results" / "m0" / "baselines_dev.v2.json").read_text())["fields"]["f1"]
    assert got == {c: v["best"] for c, v in v2.items()}
