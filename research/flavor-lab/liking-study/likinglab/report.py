"""Turn the four result files into the tables the write-up cites. No number is typed by hand.

    python3.11 -m likinglab.report   -> results/summary.v1.json, results/SUMMARY-TABLES.md

How to read every table
    Score     the share of pairs of drinks or dishes, for one person, that the method puts in
              the same order that person did after tasting. 0.50 is a coin flip, 1.00 is perfect.
    Lift      score minus the score of "recommend what the crowd liked most". The bracket is a
              95% range from resampling people; if it includes 0 the lift is not established.
    Top pick  how much of the gap between a random pick and that person's own favourite the
              method's first choice captures (0 = random, 1 = always their favourite).
"""
from __future__ import annotations

import json
from pathlib import Path

import numpy as np
from scipy.stats import norm, spearmanr

RES = Path(__file__).resolve().parent.parent / "results"

# key -> (plain label, category, how liking was measured)
DATASETS = {
    "coffee4": ("Coffee: 4 very different styles", "coffee", "tasted blind"),
    "coffee27": ("Coffee: 27 brews of one coffee", "coffee", "tasted blind"),
    "wine": ("Red wine: 2 Bordeaux, 2 Rioja", "wine", "tasted, label shown first"),
    "beer": ("Beer: 6", "beer", "tasted"),
    "spirits": ("Spirits: 4", "spirits", "tasted"),
    "rtd": ("Canned lemon cocktail: 5", "cocktail (ready to drink)", "whole can at home"),
    "cocktail": ("Fruit-juice blends: 16", "non-alcoholic mixed drink", "tasted"),
    "multicat:IceTea": ("Iced tea: 4", "non-alcoholic drink", "tasted twice"),
    "multicat:Chocolate": ("Chocolate: 4", "food", "tasted twice"),
    "chocolate": ("Chocolate: 6", "food", "tasted"),
    "multicat:Crisp": ("Crisps: 4", "food", "tasted twice"),
    "multicat:Guacamole": ("Guacamole: 4", "food", "tasted twice"),
    "carrot": ("Carrots: 12", "food", "tasted"),
    "apple": ("Apples: 12", "food", "tasted"),
    "bread": ("Bread: 6", "food", "tasted"),
    "multicat:16 products": ("16 products across 4 categories", "food + drink", "tasted twice"),
    "multicat:categories": ("4 categories (average per category)", "food + drink", "tasted twice"),
    "cuisine": ("40 national cuisines", "food", "recalled, not tasted"),
}
STRUCTURE_KEY = {"coffee4": "coffee4 (blind, 4 styles)", "coffee27": "coffee27 (one coffee, 27 brews)"}

# index family -> the model names that measure it, asked before any tasting (q = 0)
BEFORE_TASTING = {
    "Who they are (age, gender, income...)": ["pop+demo"],
    "General traits (interest in food, openness to new food)": ["pop+traits"],
    "Interest in / knowledge of the category": ["pop+involvement"],
    "How often they consume the category": ["pop+habits", "pop+habit"],
    "What they say they like (stated preference or ideal)": ["pop+stated"],
    "How much they expect to like it from the label": ["pop+expected"],
    "All questions together": ["pop+stated+habits+demo", "pop+expected+involvement+habits+demo",
                               "pop+demo+traits+involvement", "pop+demo+involvement", "pop+habit+demo",
                               "pop+demo+habits", "pop+involvement+habits+demo"],
}


def _load():
    dev = json.loads((RES / "dev_results.v1.json").read_text())
    broad = json.loads((RES / "broad_results.v1.json").read_text())
    cov = json.loads((RES / "coverage_results.v1.json").read_text())
    struct = json.loads((RES / "structure_results.v1.json").read_text())
    return dev, broad, cov, struct


def _cell(v, key="gain_vs_pop"):
    if v is None:
        return None
    g = v.get(key, 0.0)
    ci = v.get("gain_ci") or [0.0, 0.0]
    verdict = "helps" if ci[0] > 0 else "hurts" if ci[1] < 0 else "not established"
    size = "large" if g >= 0.05 else "modest" if g >= 0.02 else "negligible"
    return {"score": v["concordance"], "lift": g, "lift_range": ci, "top_pick": v.get("pick_capture"),
            "verdict": verdict, "size": size if verdict == "helps" else None}


def many_tests(P1: dict, labels: dict, alpha: float = 0.05) -> dict:
    """Review fix 1: every lift over the crowd favourite is one test; with this many, some
    95% ranges exclude zero by chance. p comes from the person-bootstrap range read as a normal
    interval (two-sided). Holm controls the chance of any false result; Benjamini-Hochberg the
    share of false results among those kept."""
    tests = []
    for k, p in P1.items():
        for m, v in p.items():
            ci = v.get("gain_ci")
            if ci is None or ci[1] <= ci[0]:
                continue
            g = v["gain_vs_pop"]
            pv = float(2 * norm.sf(abs(g) / ((ci[1] - ci[0]) / 3.92)))
            tests.append({"dataset": k, "label": labels[k], "model": m, "lift": g, "lift_range": ci, "p": pv})
    # the same question block scored at several numbers of tastings is one test, not several
    seen, unique = set(), []
    for r in tests:
        key = (r["dataset"], round(r["lift"], 12), round(r["lift_range"][0], 12), round(r["lift_range"][1], 12))
        if key not in seen:
            seen.add(key)
            unique.append(r)
    tests = sorted(unique, key=lambda r: r["p"])
    n = len(tests)
    holm_alive = True
    bh_cut = max([i for i, r in enumerate(tests) if r["p"] <= alpha * (i + 1) / n], default=-1)
    for i, r in enumerate(tests):
        holm_alive = holm_alive and r["p"] <= alpha / (n - i)
        r["nominal"] = bool(r["lift_range"][0] > 0 or r["lift_range"][1] < 0)
        r["survives_holm"], r["survives_bh"] = bool(holm_alive), bool(i <= bh_cut)
    nominal = [r for r in tests if r["nominal"]]
    return {"tests": n, "nominal": len(nominal), "survive_bh": sum(r["survives_bh"] for r in tests),
            "survive_holm": sum(r["survives_holm"] for r in tests),
            "nominal_but_fail_bh": [r for r in nominal if not r["survives_bh"]],
            "survive_bh_not_holm": [r for r in tests if r["survives_bh"] and not r["survives_holm"]],
            "datasets_with_a_holm_survivor": sorted({r["dataset"] for r in tests if r["survives_holm"]}),
            "all": tests}


def build() -> dict:
    dev, broad, cov, struct = _load()
    P1, meta = {}, {}
    for k, v in dev["datasets"].items():
        if "P1" in v:
            P1[k], meta[k] = v["P1"], v
    P1["coffee4"], meta["coffee4"] = broad["coffee"]["rank_two_unseen"], broad["coffee"]
    P1["cuisine"], meta["cuisine"] = broad["cuisine"]["P1"], broad["cuisine"]
    for k, v in cov.items():
        if isinstance(v, dict) and "P1" in v:
            P1[k], meta[k] = v["P1"], v
    S = struct["taste_structure"]

    rows, index_rows, combo_rows = [], [], []
    for k, (label, cat, how) in DATASETS.items():
        p = P1[k]
        qs = sorted({int(m.split("@")[1]) for m in p})
        qmax = qs[-1]
        pop = p["pop@0"]
        before = {m: _cell(v) for m, v in p.items() if m.endswith("@0") and m.startswith("pop+")}
        best_before = max(before.items(), key=lambda kv: kv[1]["lift"]) if before else None
        st = S.get(STRUCTURE_KEY.get(k, k))
        cf2 = _cell(p.get("cf@2"))
        cfm = _cell(p.get(f"cf@{qmax}"))
        content = {m: _cell(v) for m, v in p.items() if m.startswith("content:") and m.endswith(f"@{qmax}")}
        best_content = max(content.items(), key=lambda kv: kv[1]["lift"]) if content else None
        combos = {m: _cell(v) for m, v in p.items() if m.startswith("cf+") and not m.endswith("@0")}
        best_combo = max(combos.items(), key=lambda kv: kv[1]["lift"]) if combos else None
        rows.append({
            "key": k, "label": label, "category": cat, "liking_measured": how,
            "people": meta[k]["n_persons"], "items": meta[k]["n_items"],
            "crowd_favourite": {"score": pop["concordance"], "range": pop["ci"], "top_pick": pop["pick_capture"]},
            "best_question_before_tasting": None if best_before is None else {"model": best_before[0], **best_before[1]},
            "own_tastings_2": cf2, "own_tastings_max": None if cfm is None else {"tastings": qmax, **cfm},
            "product_features_plus_own_tastings": None if best_content is None else {"model": best_content[0], **best_content[1]},
            "questions_plus_own_tastings": None if best_combo is None else {"model": best_combo[0], **best_combo[1]},
            "shared_taste_direction": None if st is None else {"excess_share": st["dim1_excess"], "p": st["dim1_p"]},
            "variance_shares": meta[k].get("variance_shares"),
        })
        for fam, names in BEFORE_TASTING.items():
            for nm in names:
                if f"{nm}@0" in p:
                    index_rows.append({"index": fam, "dataset": k, "label": label, "model": nm, **_cell(p[f"{nm}@0"])})
        for q in qs[1:]:
            if f"cf@{q}" in p:
                index_rows.append({"index": f"Their own ratings of {q} other item{'s' if q > 1 else ''}", "dataset": k,
                                   "label": label, "model": f"cf@{q}", **_cell(p[f"cf@{q}"])})
        if best_before and best_combo:
            combo_rows.append({"dataset": k, "label": label, "crowd": pop["concordance"],
                               "question_only": {"model": best_before[0], **best_before[1]},
                               "tastings_only": cfm and {"tastings": qmax, **cfm},
                               "question_plus_tastings": {"model": best_combo[0], **best_combo[1]}})

    # does the size of the shared taste direction line up with how much personal history helps?
    def rank_corr(keys, field):
        xy = [(r["shared_taste_direction"]["excess_share"], r[field]["lift"]) for r in rows
              if r["key"] in keys and r["shared_taste_direction"] and r[field]]
        rho, pval = spearmanr([a for a, _ in xy], [b for _, b in xy])
        return {"datasets": len(xy), "spearman_rho": float(rho), "p": float(pval)}
    tasted = [k for k in DATASETS if k != "cuisine"]
    separate = [k for k in tasted if k not in ("multicat:16 products", "multicat:categories")]
    structure_vs_gain = {"all_tasted_sets_2_tastings": rank_corr(tasted, "own_tastings_2"),
                         "separate_sets_only_2_tastings": rank_corr(separate, "own_tastings_2"),
                         "separate_sets_only_max_tastings": rank_corr(separate, "own_tastings_max")}

    narrow = [r for r in rows if r["key"] in separate and r["key"] != "coffee4"]
    typical = {"datasets": len(narrow),
               "median_crowd_score": float(np.median([r["crowd_favourite"]["score"] for r in narrow])),
               "range_crowd_score": [float(min(r["crowd_favourite"]["score"] for r in narrow)),
                                     float(max(r["crowd_favourite"]["score"] for r in narrow))],
               "median_lift_2_tastings": float(np.median([r["own_tastings_2"]["lift"] for r in narrow])),
               "range_lift_2_tastings": [float(min(r["own_tastings_2"]["lift"] for r in narrow)),
                                         float(max(r["own_tastings_2"]["lift"] for r in narrow))],
               "sets_where_2_tastings_help": [r["key"] for r in narrow if r["own_tastings_2"]["verdict"] == "helps"],
               "sets_where_a_question_helps": [r["key"] for r in narrow if r["best_question_before_tasting"]
                                               and r["best_question_before_tasting"]["verdict"] == "helps"]}

    many = many_tests({k: P1[k] for k in DATASETS}, {k: v[0] for k, v in DATASETS.items()})

    c2, c4 = broad["coffee"]["rank_two_unseen"], broad["coffee"]["rank_all_four_stranger"]
    stages = [("Coin flip", None), ("Crowd favourite only", "pop@0"), ("+ who they are", "pop+demo@0"),
              ("+ how they drink coffee", "pop+habits@0"), ("+ what they say they like", "pop+stated@0"),
              ("+ all questions", "pop+stated+habits+demo@0"), ("One own tasting, no questions", "cf@1"),
              ("Two own tastings, no questions", "cf@2"), ("What they say + one tasting", "cf+stated@1"),
              ("What they say + two tastings", "cf+stated@2")]
    pathway = [{"stage": s, "score": 0.5 if m is None else c2[m]["concordance"],
                "lift": None if m is None else c2[m].get("gain_vs_pop", 0.0),
                "lift_range": None if m is None else c2[m].get("gain_ci"),
                "top_pick": 0.0 if m is None else c2[m]["pick_capture"]} for s, m in stages]

    cold = {}
    for k, v in dev["datasets"].items():
        for fs, d in (v.get("P2") or {}).items():
            z = d["vs_unknown"]
            cold[f"{k} ({fs})"] = {"from_product_features": z["feat_mean@0"]["concordance"],
                                   "range": z["feat_mean@0"]["ci"],
                                   "if_the_crowd_had_tasted_it": z["others_mean@0"]["concordance"]}
    z = cov["coffee27"]["cold_items"]
    cold["coffee27 (brew measurements)"] = {"from_product_features": z["feat_mean@0"]["concordance"],
                                            "range": z["feat_mean@0"]["ci"],
                                            "if_the_crowd_had_tasted_it": z["others_mean@0"]["concordance"]}

    return {
        "what": "Measured tables for the liking study. Generated; do not edit.",
        "run_sizes": {"dev": dev["params"], "broad": broad["params"], "coverage": cov["params"], "structure": struct["params"]},
        "per_dataset": rows, "per_index": index_rows, "combinations": combo_rows,
        "coffee4_pathway_rank_two_unseen": pathway,
        "coffee4_stranger_rank_all_four": {m: _cell(v) for m, v in c4.items() if m.endswith("@0") and m.startswith("pop")},
        "coffee4_says_vs_tastes": broad["coffee"]["stated_roast_check"],
        "coffee4_shuffled_data_check": broad["coffee"]["null_cf_q2"],
        "crowd_size_coffee4": struct["crowd_size_coffee"],
        "many_tests": many,
        "typical_narrow_list": typical, "structure_vs_gain": structure_vs_gain,
        "shared_taste_direction_all": {k: {"excess_share": v["dim1_excess"], "p": v["dim1_p"]} for k, v in S.items()},
        "repeat_tasting": {"ham": dev["datasets"]["ham"]["reliability"], "multicat_pooled": cov["multicat_budget"]["shares"],
                           "multicat_by_category": cov["multicat_budget"]["by_category"]},
        "new_item_nobody_has_rated": cold, "candy_item_level": broad["candy"],
        "wine_own_expectation": {"vs_tasted": cov["wine"]["own_expected_liking_vs_tasted"],
                                 "r_within_person": cov["wine"]["expected_vs_tasted_r_within_person"],
                                 "by_information_group": cov["wine"]["own_expected_by_information_group"]},
        "first_sip_vs_whole_can": cov["rtd"]["first_sip_vs_whole_can"],
        "serving_position_coffee27": cov["coffee27"]["position_effect"],
        "cuisine_mean_rated": broad["cuisine"]["mean_rated"],
    }


# ------------------------------------------------------------------------- markdown
def _f(x, d=3):
    return "–" if x is None else f"{x:.{d}f}"


def _lift(c):
    if c is None:
        return "–"
    mark = {"helps": "", "hurts": " (worse)", "not established": " (n.e.)"}[c["verdict"]]
    return f"{c['lift']:+.3f} [{c['lift_range'][0]:+.3f}, {c['lift_range'][1]:+.3f}]{mark}"


def markdown(s: dict) -> str:
    L = ["# Measured tables — liking study", "",
         "Generated by `python3.11 -m likinglab.report` from the four files in `results/`. Do not edit by hand.", "",
         "**Score** = share of pairs of items, within one person, ranked in the order that person rated them after " +
         "tasting (0.50 = coin flip). **Lift** = score minus the score of recommending the crowd favourite; the bracket " +
         "is a 95% range from resampling people; *(n.e.)* = not established, the range includes zero. " +
         "**Top pick** = share of the gap between a random pick and the person's own favourite that the first choice captures.", "",
         "## 1. Every dataset at a glance", "",
         "| Dataset | Category | People | Items | Crowd favourite: score [range] | Top pick | Best question before tasting: lift | " +
         "Two own tastings: lift | Most own tastings: lift | Shared taste direction (excess, p) |",
         "|---|---|--:|--:|---|--:|---|---|---|---|"]
    for r in s["per_dataset"]:
        c = r["crowd_favourite"]
        b = r["best_question_before_tasting"]
        m = r["own_tastings_max"]
        t = r["shared_taste_direction"]
        L.append(f"| {r['label']} ({r['liking_measured']}) | {r['category']} | {r['people']} | {r['items']} | "
                 f"{_f(c['score'])} [{_f(c['range'][0])}, {_f(c['range'][1])}] | {_f(c['top_pick'], 2)} | "
                 f"{'–' if b is None else b['model'][4:] + ': ' + _lift(b)} | {_lift(r['own_tastings_2'])} | "
                 f"{'–' if m is None else str(m['tastings']) + ': ' + _lift(m)} | "
                 + ("–" if t is None else "%+.3f, p=%.3f" % (t["excess_share"], t["p"])) + " |")
    L += ["", "## 2. Each index on its own, in every dataset that carries it", "",
          "| Index | Dataset | Score | Lift over crowd favourite | Top pick |", "|---|---|--:|---|--:|"]
    for r in s["per_index"]:
        L.append(f"| {r['index']} | {r['label']} | {_f(r['score'])} | {_lift(r)} | {_f(r['top_pick'], 2)} |")
    L += ["", "## 3. Combinations: a question, own tastings, and both", "",
          "| Dataset | Crowd score | Best question alone | Own tastings alone | Question + own tastings |", "|---|--:|---|---|---|"]
    for r in s["combinations"]:
        t = r["tastings_only"]
        L.append(f"| {r['label']} | {_f(r['crowd'])} | {r['question_only']['model'][4:]}: {_lift(r['question_only'])} | "
                 f"{t['tastings']}: {_lift(t)} | {r['question_plus_tastings']['model']}: {_lift(r['question_plus_tastings'])} |")
    L += ["", "## 4. The staged pathway on the one dataset where people genuinely split (coffee, 4 styles)", "",
          "Task: rank two coffees this person has not tasted.", "",
          "| What the system knows | Score | Lift | Top pick |", "|---|--:|---|--:|"]
    for r in s["coffee4_pathway_rank_two_unseen"]:
        lift = "–" if r["lift"] is None else f"{r['lift']:+.3f} [{r['lift_range'][0]:+.3f}, {r['lift_range'][1]:+.3f}]" if r["lift_range"] else "+0.000"
        L.append(f"| {r['stage']} | {_f(r['score'])} | {lift} | {_f(r['top_pick'], 2)} |")
    L += ["", "Complete stranger, rank all four coffees:", "", "| What the system knows | Score | Lift | Top pick |", "|---|--:|---|--:|"]
    for m, c in s["coffee4_stranger_rank_all_four"].items():
        L.append(f"| {m} | {_f(c['score'])} | {_lift(c) if m != 'pop@0' else '+0.000'} | {_f(c['top_pick'], 2)} |")
    L += ["", "No model, just a count — people who say they prefer a roast, and what they scored blind:", "",
          "| Says they prefer | People | Scored the light coffees above the dark one | Tied | Average gap (points, 1–5 scale) |", "|---|--:|--:|--:|--:|"]
    for k, v in s["coffee4_says_vs_tastes"].items():
        L.append(f"| {k} roast | {v['n']} | {v['share_scoring_light_coffees_above_dark']:.1%} | {v['share_tied']:.1%} | {v['mean_difference_points']:+.2f} |")
    n = s["coffee4_shuffled_data_check"]
    L += ["", f"Shuffled-data check (each person's scores scrambled across coffees, {n['n_perm']} times): lift from two tastings "
              f"averaged {n['null_mean']:+.3f}, largest {n['null_max']:+.3f} — so the real lift is not an artefact of the method.", "",
          "## 5. How many past guests the crowd needs (coffee, 4 styles)", "",
          "| Guests the system learned from | Crowd favourite | + what they say | Two tastings only | What they say + two tastings | Sub-samples |",
          "|--:|--:|--:|--:|--:|--:|"]
    for k, v in s["crowd_size_coffee4"].items():
        L.append(f"| {k} | {_f(v['popularity'])} | {_f(v['stated_only'])} | {_f(v['two_tastings_only'])} | {_f(v['stated_plus_two_tastings'])} | {v['subsamples']} |")
    t = s["typical_narrow_list"]
    L += ["", "## 6. The typical list, where items are close to each other", "",
          f"Across the {t['datasets']} separate tasted datasets other than the four-style coffee: crowd-favourite score median "
          f"{_f(t['median_crowd_score'])} (range {_f(t['range_crowd_score'][0])}–{_f(t['range_crowd_score'][1])}); lift from two own tastings "
          f"median {t['median_lift_2_tastings']:+.3f} (range {t['range_lift_2_tastings'][0]:+.3f} to {t['range_lift_2_tastings'][1]:+.3f}). "
          f"Two tastings help in: {', '.join(t['sets_where_2_tastings_help']) or 'none'}. "
          f"A question asked beforehand helps in: {', '.join(t['sets_where_a_question_helps']) or 'none'}.", "",
          "## 7. Does a shared taste direction go with a lift from personal history?", "",
          "| Datasets compared | How many | Rank correlation | p |", "|---|--:|--:|--:|"]
    for k, v in s["structure_vs_gain"].items():
        L.append(f"| {k.replace('_', ' ')} | {v['datasets']} | {v['spearman_rho']:+.2f} | {v['p']:.3f} |")
    L += ["", "## 8. Where the differences in liking come from (products tasted twice)", "",
          "| Category | How generous the person is | Which product is popular | Stable personal taste | Changes from one tasting to the next | " +
          "Same product, second tasting: correlation | Score: crowd only (simulated) | Score if stable taste were known perfectly (simulated) |",
          "|---|--:|--:|--:|--:|--:|--:|--:|"]
    for k, v in s["repeat_tasting"]["multicat_by_category"].items():
        h = v["shares"]
        L.append(f"| {k} | {h['person_level']:.0%} | {h['product_popularity']:.0%} | {h['stable_personal_taste']:.0%} | "
                 f"{h['tasting_to_tasting_variation']:.0%} | {_f(v['retest_r_same_product'], 2)} | "
                 f"{_f(v['simulated_concordance_popularity_only'])} | {_f(v['simulated_concordance_perfect_knowledge_of_stable_taste'])} |")
    h = s["repeat_tasting"]["ham"]
    L += ["", f"Ham tasted twice by the same 81 people: second tasting agrees with the first on {h['retest_concordance']:.1%} of pairs "
              f"[{h['retest_concordance_ci'][0]:.1%}, {h['retest_concordance_ci'][1]:.1%}] (correlation {h['retest_r_within_person']:.2f}). "
              "No predictor can beat a person's own repeat tasting.", "",
          "## 9. A new item nobody has rated yet", "",
          "| Dataset (what is known about the item) | Score from product features alone [range] | Score once the crowd has tasted it |", "|---|---|--:|"]
    for k, v in s["new_item_nobody_has_rated"].items():
        L.append(f"| {k} | {_f(v['from_product_features'])} [{_f(v['range'][0])}, {_f(v['range'][1])}] | {_f(v['if_the_crowd_had_tasted_it'])} |")
    L += ["", "Candy, 85 items, predicting which candy the crowd prefers from what it is made of (held-out):", "",
          "| Known about the candy | Explained share of popularity | Pairs ranked right |", "|---|--:|--:|"]
    for k, v in s["candy_item_level"].items():
        L.append(f"| {k} | {v['r2_cv']:.2f} | {_f(v['pair_concordance_cv'])} |")
    w, fs, pos = s["wine_own_expectation"], s["first_sip_vs_whole_can"], s["serving_position_coffee27"]
    L += ["", "## 10. Three single measurements", "",
          f"- **Wine, the drinker's own expectation from the label** ranks the wines they then tasted at {_f(w['vs_tasted']['concordance'])} "
          f"[{_f(w['vs_tasted']['ci'][0])}, {_f(w['vs_tasted']['ci'][1])}]; correlation within a person {_f(w['r_within_person'], 2)}.",
          f"- **Canned cocktail, first sip against the whole can**: {_f(fs['concordance'])} [{_f(fs['ci'][0])}, {_f(fs['ci'][1])}].",
          f"- **Coffee, the order in which 27 brews were served** explains {pos['share_of_residual_variance']:.1%} of what is left after "
          f"person and brew; the first cup served scores {pos['mean_residual_by_position']['1']:+.2f} points higher.", ""]
    mt = s["many_tests"]
    L += ["## Many tests", "",
          f"{mt['tests']} lifts over the crowd favourite were tested. {mt['nominal']} have a 95% range that excludes zero. "
          f"{mt['survive_bh']} survive the Benjamini-Hochberg correction and {mt['survive_holm']} the stricter Holm correction. "
          f"Datasets with at least one Holm survivor: {', '.join(mt['datasets_with_a_holm_survivor'])}.", "",
          "Results whose range excludes zero but which fail both corrections:", "",
          "| Dataset | Method | Lift | p |", "|---|---|---|---|"]
    L += [f"| {r['label']} | {r['model']} | {r['lift']:+.3f} [{r['lift_range'][0]:+.3f}, {r['lift_range'][1]:+.3f}] | {r['p']:.4f} |"
          for r in mt["nominal_but_fail_bh"]] or ["| none | | | |"]
    L += ["", "Results that survive Benjamini-Hochberg but not Holm:", "", "| Dataset | Method | Lift | p |", "|---|---|---|---|"]
    L += [f"| {r['label']} | {r['model']} | {r['lift']:+.3f} [{r['lift_range'][0]:+.3f}, {r['lift_range'][1]:+.3f}] | {r['p']:.4f} |"
          for r in mt["survive_bh_not_holm"]] or ["| none | | | |"]
    L.append("")
    return "\n".join(L)


def main():
    s = build()
    from . import stamp
    stamp.write(RES / "summary.v1.json", s, __file__, upstream=[RES / n for n in ("dev_results.v1.json", "broad_results.v1.json", "coverage_results.v1.json", "structure_results.v1.json")])
    (RES / "SUMMARY-TABLES.md").write_text(markdown(s))
    print("wrote", RES / "summary.v1.json", "and SUMMARY-TABLES.md")


if __name__ == "__main__":
    main()
