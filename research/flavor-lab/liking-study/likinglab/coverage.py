"""Coverage datasets: one tasted-liking study per drink class the first round lacked.

wine      251 French/Spanish consumers x 4 red wines (2 Bordeaux, 2 Rioja). Each person
          gave EXPECTED liking from the label before tasting, then liking after tasting.
beer      160 Danish consumers x 6 craft beers, with neophilia and beer-knowledge scores.
spirits   103 consumers in Mexicali x 4 distilled spirits (no covariates in the file).
rtd       193 Japanese consumers x 5 canned lemon alcoholic drinks drunk at home, one can
          a day: liking at sips 1, 4, 7 and satisfaction after the whole can.
coffee27  118 consumers x 27 brews of one coffee (brew temperature x strength x extraction).
multicat  436 French consumers x 4 categories (chocolate, crisps, guacamole, ice tea) x 4
          products, with one blind replicate per category: the only set here that
          separates between-category taste, within-category taste and tasting noise.

    Rscript --vanilla likinglab/extract_d4cs.R data/raw/d4cs_beer data/processed/beer
    python3.11 -m likinglab.coverage [--fast]   -> results/coverage_results.v1.json
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd

from . import core as C
from . import protocols as P

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "data" / "raw"
OUT = ROOT / "results" / "coverage_results.v1.json"
FREQ = {"never": 0, "less_than_once_month": 1, "at_least_once_month": 2, "at_least_once_week": 3}


def _auto(df: pd.DataFrame) -> np.ndarray:
    """Numeric columns as they are, text columns as 0/1 dummies."""
    num = df.apply(pd.to_numeric, errors="coerce")
    is_num = num.notna().sum() >= 0.9 * df.notna().sum()
    parts = [num.loc[:, is_num].to_numpy(float)]
    if (~is_num).any():
        parts.append(pd.get_dummies(df.loc[:, ~is_num].astype("object")).to_numpy(float))
    return np.hstack(parts)


def _wide(long: pd.DataFrame, person: str, item: str, value: str) -> pd.DataFrame:
    return long.pivot_table(index=person, columns=item, values=value, aggfunc="mean")


def _concordance_raw(score: np.ndarray, actual: np.ndarray, boot: int = 2000, seed: int = 5) -> dict:
    """Within-person pairwise concordance of any persons x items score, no model fitted."""
    cc = np.array([C.pair_counts(score[i], actual[i]) for i in range(len(actual))])
    rng = np.random.default_rng(seed)
    idx = rng.integers(0, len(cc), size=(boot, len(cc)))
    b = cc[idx, 0].sum(1) / cc[idx, 1].sum(1)
    return {"concordance": float(cc[:, 0].sum() / cc[:, 1].sum()),
            "ci": [float(np.quantile(b, .025)), float(np.quantile(b, .975))], "pairs": float(cc[:, 1].sum())}


# ------------------------------------------------------------------------- loaders
def load_wine() -> C.Dataset:
    x = RAW / "mendeley_bordeaux_rioja" / "data.xlsx"
    pe = pd.read_excel(x, sheet_name="Participants").set_index("Participant")
    q = pd.read_excel(x, sheet_name="Qualities")
    SL, EL = _wide(q, "Participant", "Wine", "SL1"), _wide(q, "Participant", "Wine", "EL1")
    keep = SL.notna().all(1) & EL.loc[SL.index].notna().all(1)
    SL, EL = SL[keep], EL.loc[SL.index[keep]]
    pe = pe.loc[SL.index]
    ds = C.Dataset("wine", SL.to_numpy(float), list(SL.index), list(SL.columns), scale=(1, 7))
    know = [c for c in pe.columns if c.startswith(("PCI", "SWK"))]
    habit = [c for c in pe.columns if c.startswith(("CP", "AC", "VB", "PP"))]
    b = {"expected": EL.to_numpy(float), "involvement": _auto(pe[know]), "habits": _auto(pe[habit]),
         "demo": _auto(pe[["Age", "Gender", "PCS", "Diploma", "Income", "Panel"]])}
    b["involvement+habits+demo"] = np.hstack([b["involvement"], b["habits"], b["demo"]])
    b["expected+involvement+habits+demo"] = np.hstack([b["expected"], b["involvement+habits+demo"]])
    ds.extra.update(blocks=b, expected=EL.to_numpy(float), group=pe["Group"].to_numpy())
    return ds


def load_beer() -> C.Dataset:
    r = pd.read_csv(ROOT / "data" / "processed" / "beer" / "beerliking.csv")
    Y = _wide(r, "Consumer.ID", "Beer", "Liking").dropna()
    pe = r.drop_duplicates("Consumer.ID").set_index("Consumer.ID").loc[Y.index]
    ds = C.Dataset("beer", Y.to_numpy(float), list(Y.index), list(Y.columns), scale=(1, 7))
    b = {"demo": _auto(pe[["Gender", "Age", "Income", "Householdsize"]]),
         "traits": _auto(pe[["Interest in food", "neophilia"]]),
         "involvement": _auto(pe[["Beer types/month", "Interest in beer", "Beer knowledge", "Ingredients/labels",
                                  "Future interest in beer"]])}
    b["demo+traits+involvement"] = np.hstack(list(b.values()))
    ds.extra["blocks"] = b
    return ds


def load_spirits() -> C.Dataset:
    h = pd.read_csv(RAW / "mendeley_spirits_mexicali" / "hedonic_matrix.csv")
    Y = _wide(h, "Consumer", "Sample", "HEDONIC").dropna()
    return C.Dataset("spirits", Y.to_numpy(float), list(Y.index), [str(c) for c in Y.columns], scale=(1, 9))


def load_rtd() -> C.Dataset:
    x = RAW / "mendeley_chuhai" / "data_paper.xlsx"
    h = pd.read_excel(x, sheet_name="Hedonic")
    sat = _wide(h[h.Attribute == "Satisfaction"], "Consumer", "Product", "Score").dropna()
    sip1 = _wide(h[(h.Attribute == "Liking") & (h.Sip == 1)], "Consumer", "Product", "Score").reindex(sat.index)
    pe = pd.read_excel(x, sheet_name="Consumers").set_index("Consumer").reindex(sat.index)   # a few panelists lack a profile row
    ds = C.Dataset("rtd", sat.to_numpy(float), list(sat.index), list(sat.columns), scale=(0, 10))
    ds.extra["blocks"] = {"demo+habits": _auto(pe[["Gender", "Age", "Frequency", "Brand", "Panel"]])}
    ds.extra["first_sip"] = sip1.to_numpy(float)
    return ds


def load_coffee27() -> C.Dataset:
    c = pd.read_csv(RAW / "zenodo_ucdavis_coffee" / "cotter_dataset.csv")
    Y = _wide(c, "Judge", "Brew", "Liking").dropna()
    c["TA"] = c["Final NaOH"] - c["Initial NaOH"]
    feats = c.groupby("Brew")[["TDS__1", "Percent Extraction", "pH", "TA", "Brew Temperature", "Pour Temp"]].mean().loc[Y.columns]
    ds = C.Dataset("coffee27", Y.to_numpy(float), list(Y.index), list(Y.columns), scale=(1, 9))
    ds.X["compo"] = feats.to_numpy(float)
    ds.extra["frame"] = c
    return ds


def _multicat_frames():
    x = RAW / "mendeley_multicategory" / "datapaper.xlsx"
    L = pd.read_excel(x, sheet_name="Liking")
    pe = pd.read_excel(x, sheet_name="Consumer").set_index("Consumer")
    return L, pe


def load_multicat(category: str | None = None, level: str = "product") -> C.Dataset:
    """level='product': the 16 distinct products (or 4 of one category);
    level='category': each person's mean liking of each of the 4 categories."""
    L, pe = _multicat_frames()
    first = L[~L.Product.str.endswith("_rep")]
    if category:
        first = first[first.ProductCategory == category]
    Y = (_wide(first, "Consumer", "ProductCategory", "Liking") if level == "category"
         else _wide(first, "Consumer", "Product", "Liking")).dropna()
    pe = pe.loc[Y.index]
    name = "multicat" + (f":{category}" if category else "") + (":categories" if level == "category" else "")
    ds = C.Dataset(name, Y.to_numpy(float), list(Y.index), list(Y.columns), scale=(1, 9))
    hab = pe[[c for c in pe.columns if c.startswith("Consumption_")]].apply(lambda s: s.map(FREQ)).to_numpy(float)
    ds.extra["blocks"] = {"habit": hab, "demo": _auto(pe[["Gender", "Age"]]),
                          "habit+demo": np.hstack([hab, _auto(pe[["Gender", "Age"]])])}
    return ds


# --------------------------------------------------------------- dataset-specific pieces
def multicat_budget() -> dict:
    """Where the liking variance sits: between categories, within a category, or in noise.

    Balanced persons x 4 categories x 4 products; tasting noise is measured from the blind
    replicate in each category (half the variance of the two tastings' difference)."""
    L, _ = _multicat_frames()
    cats = sorted(L.ProductCategory.unique())
    first = L[~L.Product.str.endswith("_rep")]
    wide = _wide(first, "Consumer", "Product", "Liking").dropna()
    A = np.stack([wide[sorted(first[first.ProductCategory == c].Product.unique())].to_numpy(float) for c in cats], axis=1)
    nP, nC, nK = A.shape
    mu = A.mean()
    a = A.mean((1, 2)) - mu
    g = A.mean((0, 2)) - mu
    pc = A.mean(2) - mu - a[:, None] - g[None, :]
    bck = A.mean(0) - A.mean((0, 2))[:, None]
    resid = A - (mu + a[:, None, None] + g[None, :, None] + pc[:, :, None] + bck[None, :, :])
    ms_p = nC * nK * (a ** 2).sum() / (nP - 1)
    ms_pc = nK * (pc ** 2).sum() / ((nP - 1) * (nC - 1))
    ms_res = (resid ** 2).sum() / (nC * (nP - 1) * (nK - 1))
    noise, retest = {}, {}
    for c in cats:
        reps = [p for p in L[L.ProductCategory == c].Product.unique() if p.endswith("_rep")]
        w = _wide(L[L.Product.isin([reps[0], reps[0][:-4]])], "Consumer", "Product", "Liking").dropna()
        d = (w[reps[0]] - w[reps[0][:-4]]).to_numpy(float)
        noise[c] = float(d.var(ddof=1) / 2)
        retest[c] = {"n": int(len(d)), "r": float(np.corrcoef(w.iloc[:, 0], w.iloc[:, 1])[0, 1]),
                     "mean_shift_second_tasting": float(d.mean())}
    s_e = float(np.mean(list(noise.values())))
    comp = {"person_level": max((ms_p - ms_pc) / (nC * nK), 0.0),
            "category_popularity": float((g ** 2).mean()),
            "person_x_category (broad personal taste)": max((ms_pc - ms_res) / nK, 0.0),
            "product_popularity_within_category": float((bck ** 2).mean()),
            "person_x_product_within_category (fine personal taste, stable)": max(ms_res - s_e, 0.0),
            "tasting_noise": s_e}
    tot = sum(comp.values())
    return {"n_persons": nP, "variance_components": comp, "shares": {k: v / tot for k, v in comp.items()},
            "retest_by_category": retest, "by_category": {c: category_budget(L, c) for c in cats}}


def category_budget(L: pd.DataFrame, cat: str, n_sim: int = 20000, seed: int = 11, n_boot: int = 1000) -> dict:
    """One category: popularity, stable personal taste and tasting-to-tasting variation,
    then a simulation of what a perfect predictor of the stable part could score."""
    sub = L[L.ProductCategory == cat]
    rep = [p for p in sub.Product.unique() if p.endswith("_rep")][0]
    A = _wide(sub[~sub.Product.str.endswith("_rep")], "Consumer", "Product", "Liking").dropna().to_numpy(float)
    nP, nK = A.shape
    mu, a, b = A.mean(), A.mean(1) - A.mean(), A.mean(0) - A.mean()
    resid = A - mu - a[:, None] - b[None, :]
    ms_res = (resid ** 2).sum() / ((nP - 1) * (nK - 1))
    w = _wide(sub[sub.Product.isin([rep, rep[:-4]])], "Consumer", "Product", "Liking").dropna()
    s_e = float((w[rep] - w[rep[:-4]]).var(ddof=1) / 2)
    fine = max(ms_res - s_e, 0.0)
    person = max((nK * (a ** 2).sum() / (nP - 1) - ms_res) / nK, 0.0)
    rng = np.random.default_rng(seed)
    stable = b[None, :] + rng.normal(0, np.sqrt(fine), (n_sim, nK))
    tasted = stable + rng.normal(0, np.sqrt(s_e), (n_sim, nK))
    conc = lambda pred: (lambda cc: float(cc[:, 0].sum() / cc[:, 1].sum()))(np.array([C.pair_counts(pred[i], tasted[i]) for i in range(n_sim)]))
    comp = {"person_level": person, "product_popularity": float((b ** 2).mean()), "stable_personal_taste": fine,
            "tasting_to_tasting_variation": s_e}
    tot = sum(comp.values())
    # Review fix 8: the estimates above are clipped at zero, which hides a negative estimate
    # (crisps) and gives no idea of the sampling error. Unclipped values and person-bootstrap
    # ranges are reported next to them. A separate generator keeps the simulation draws unchanged.
    Aw = _wide(sub[~sub.Product.str.endswith("_rep")], "Consumer", "Product", "Liking").dropna()
    common = Aw.index.intersection(w.index)
    Ac, dc = Aw.loc[common].to_numpy(float), (w.loc[common, rep] - w.loc[common, rep[:-4]]).to_numpy(float)

    def parts(Ab, db):
        n = len(Ab)
        ab, bb = Ab.mean(1) - Ab.mean(), Ab.mean(0) - Ab.mean()
        ms = ((Ab - Ab.mean() - ab[:, None] - bb[None, :]) ** 2).sum() / ((n - 1) * (nK - 1))
        se = db.var(ddof=1) / 2
        c = {"person_level": (nK * (ab ** 2).sum() / (n - 1) - ms) / nK, "product_popularity": float((bb ** 2).mean()),
             "stable_personal_taste": ms - se, "tasting_to_tasting_variation": se}
        tt = sum(max(v, 0.0) for v in c.values())
        return c, {k: max(v, 0.0) / tt for k, v in c.items()}, (ms - se) / ms

    brng = np.random.default_rng(seed + 1)
    draws = [parts(Ac[i], dc[i]) for i in (brng.integers(0, len(common), len(common)) for _ in range(n_boot))]
    rng_of = lambda xs: [float(np.quantile(xs, 0.025)), float(np.quantile(xs, 0.975))]
    unclipped = {"person_level": (nK * (a ** 2).sum() / (nP - 1) - ms_res) / nK, "stable_personal_taste": ms_res - s_e}
    return {"n_persons": nP, "shares": {k: v / tot for k, v in comp.items()},
            "unclipped_variance": {k: float(v) for k, v in unclipped.items()},
            "stable_fraction_unclipped": float((ms_res - s_e) / ms_res),
            "ranges": {"people_in_both_tastings": int(len(common)), "resamples": n_boot,
                       "shares": {k: rng_of([d[1][k] for d in draws]) for k in comp},
                       "stable_fraction_unclipped": rng_of([d[2] for d in draws])},
            "replicated_products": 1,
            "stable_fraction_of_personal_part": fine / (fine + s_e), "retest_r_same_product": float(np.corrcoef(w.iloc[:, 0], w.iloc[:, 1])[0, 1]),
            "simulated_concordance_popularity_only": conc(np.tile(b, (n_sim, 1))),
            "simulated_concordance_perfect_knowledge_of_stable_taste": conc(stable)}


def position_effect(ds: C.Dataset) -> dict:
    """Coffee27: how much of a person's leftover liking the serving position explains."""
    c = ds.extra["frame"]
    r = c["Liking"] - c.groupby("Judge")["Liking"].transform("mean") - c.groupby("Brew")["Liking"].transform("mean") + c["Liking"].mean()
    by = r.groupby(c["Position"]).mean()
    return {"share_of_residual_variance": float((r.groupby(c["Position"]).transform("mean") ** 2).sum() / (r ** 2).sum()),
            "mean_residual_by_position": {str(k): float(v) for k, v in by.items()}}


def run(ds: C.Dataset, reps: int, m: int | None = None, q_grid=P.Q_GRID, feature_sets=()) -> dict:
    out = {"n_persons": ds.n_persons, "n_items": ds.n_items, "variance_shares": P.variance_shares(ds.Y),
           "P1": P.learning_curve(ds, feature_sets, reps=reps, seed=0, m=m, q_grid=q_grid).summary("pop")}
    return out


def main(fast: bool = False):
    reps = 4 if fast else 40
    res = {"params": {"reps": reps}}
    w = load_wine()
    res["wine"] = run(w, reps, m=2, q_grid=(0, 1, 2))
    res["wine"]["own_expected_liking_vs_tasted"] = _concordance_raw(w.extra["expected"], w.Y)
    res["wine"]["expected_vs_tasted_r_within_person"] = float(np.corrcoef(
        (w.extra["expected"] - w.extra["expected"].mean(1, keepdims=True)).ravel(), (w.Y - w.Y.mean(1, keepdims=True)).ravel())[0, 1])
    res["wine"]["own_expected_by_information_group"] = {
        str(g): _concordance_raw(w.extra["expected"][w.extra["group"] == g], w.Y[w.extra["group"] == g]) for g in np.unique(w.extra["group"])}
    res["beer"] = run(load_beer(), reps)
    res["spirits"] = run(load_spirits(), reps, m=2, q_grid=(0, 1, 2))
    r = load_rtd()
    res["rtd"] = run(r, reps, m=2, q_grid=(0, 1, 2, 3))
    res["rtd"]["first_sip_vs_whole_can"] = _concordance_raw(r.extra["first_sip"], r.Y)
    c27 = load_coffee27()
    res["coffee27"] = run(c27, max(reps // 2, 2), q_grid=(0, 1, 2, 4, 8, 12, 16, 22), feature_sets=("compo",))
    res["coffee27"]["cold_items"] = P.cold_items(c27, "compo", reps=40 if fast else 400).summary("unknown")
    res["coffee27"]["position_effect"] = position_effect(c27)
    print("single-category sets done", flush=True)
    res["multicat_budget"] = multicat_budget()
    res["multicat:16 products"] = run(load_multicat(), reps, q_grid=(0, 1, 2, 4, 8, 11))
    res["multicat:categories"] = run(load_multicat(level="category"), reps, m=2, q_grid=(0, 1, 2))
    for cat in ("Chocolate", "Crisp", "Guacamole", "IceTea"):
        res[f"multicat:{cat}"] = run(load_multicat(category=cat), reps, m=2, q_grid=(0, 1, 2))
    OUT.write_text(json.dumps(res, indent=1))
    print("wrote", OUT)


if __name__ == "__main__":
    if "--budget-only" in sys.argv:              # re-measure the variance budget, keep the rest of the file
        res = json.loads(OUT.read_text())
        res["multicat_budget"] = multicat_budget()
        OUT.write_text(json.dumps(res, indent=1))
        print("wrote", OUT)
    else:
        main("--fast" in sys.argv)
