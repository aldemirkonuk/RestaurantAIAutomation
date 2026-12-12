"""The index register: every thing that could tell you, before a guest tastes, how much they will like it.

Ordered from the most general (true of the item for everyone) to the most detailed (true of
this guest, this item, this moment). For each index the register joins three things:

  studies    what published work found, pulled by id from evidence/F*.json, with the verdict of
             the adversarial re-check where one was made (evidence/A*.json)
  prior      a weight read off those studies: effect x evidence quality x knowable in a restaurant
             (the three grades are this study's reading of the literature, stated per index)
  measured   what this study measured on open tasting data, pulled from results/*.json

    python3.11 -m likinglab.register   -> INDEX-REGISTER.md, results/index_register.v1.json
"""
from __future__ import annotations

import glob
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
RES = ROOT / "results"

EFFECT = {0: "none, or did not replicate", 1: "small", 2: "moderate", 3: "large"}
KNOWABLE = {1.0: "yes — already in the system", 0.75: "yes — one question to the guest",
            0.5: "partly — needs history, an offered taste or a profile", 0.0: "no"}
PLAIN = {"stated": "what they say they like", "habits": "how often they have it", "habit": "how often they have it",
         "demo": "who they are", "involvement": "interest in / knowledge of the category", "traits": "general traits",
         "expected": "expected liking from the label", "own tastings": "their own ratings of other items",
         "crowd favourite": "crowd favourite", "everything personal": "everything personal"}

# (tier, id, name, what it is, effect 0-3, evidence 0-1, knowable 0-1, study ids, measured spec, verdict)
# measured spec: list of ("index", family) | ("tastings",) | ("note", text-building function name)
TIERS = {0: "The limit on every index", 1: "About the item — the same for every guest",
         2: "About the guest in general — the same for every item",
         3: "What the guest tells you about this category before tasting",
         4: "What the guest has already tasted", 5: "The moment"}

REGISTER = [
    (0, "L0", "How repeatable a person's own liking is",
     "The same person tasting the same thing twice does not give the same score. This is not a predictor; it caps all of them.",
     None, None, None, ["F3-22", "F2-32", "F7-26", "F3-23", "F7-25"], [("note", "repeat")],
     "Limit. A person's second tasting agrees with their first on about 79% of pairs at best, and far less for near-identical products."),
    (1, "1a", "Crowd favourite", "The average liking of the item among earlier guests.",
     2, 0.67, 1.0, ["F3-03", "F3-10", "F5-27", "F7-11"], [("note", "crowd")],
     "Use always. It is the base every other index is added to, and on most lists it is all there is."),
    (1, "1b", "What the item is made of or tastes like", "Composition, chemistry or a tasting-panel profile, used to guess the crowd's average for an item nobody has rated.",
     2, 0.67, 0.5, ["F3-11", "F4-02", "F3-06", "F3-13", "F4-06", "F4-07", "F3-18"], [("note", "cold")],
     "Use for new items only. It beats a blind guess but is worse than a handful of real ratings."),
    (1, "1c", "Price, expert scores, medals", "What the bottle costs and what critics or competitions said.",
     0, 1.0, 1.0, ["F4-24", "F5-07", "F7-13", "F7-14", "F7-17", "F7-11"], [("note", "price")],
     "Do not use as a predictor of enjoyment. Tasted blind, price does not predict liking and judges do not repeat themselves."),
    (1, "1d", "Label, brand, origin, menu wording", "What the guest reads before tasting.",
     1, 0.67, 1.0, ["F5-03", "F5-04", "F5-07", "F5-18", "F5-19", "F5-11", "F3-28"], [("note", "label")],
     "Shapes what people choose and expect; moves tasted liking only slightly. Treat as a lever on choice, not a predictor."),
    (2, "2a", "How generous a scorer the guest is", "Some people score everything high. Known after a few ratings.",
     0, 1.0, 0.5, [], [("note", "level")],
     "Irrelevant for choosing between items: it moves all of a guest's scores together."),
    (2, "2b", "Who they are", "Age, gender, income, region, household.",
     1, 0.33, 0.5, ["F1-28", "F1-29"], [("index", "Who they are (age, gender, income...)")],
     "Low priority. Small where it shows at all, and it adds nothing once the guest has said what they like."),
    (2, "2c", "Genetics and biology", "Genotype, taster status, taste-bud density.",
     1, 0.67, 0.0, ["F1-01", "F1-04", "F1-06", "F1-07", "F1-12", "F1-24", "F1-19"], [],
     "Do not pursue. Real but small, measured on questionnaires rather than tastings, and a restaurant cannot know it."),
    (2, "2d", "Personality and general traits", "Openness to new food, sensation seeking, interest in food.",
     1, 0.67, 0.5, ["F2-01", "F2-09", "F2-10", "F2-06", "F2-12"],
     [("index", "General traits (interest in food, openness to new food)")],
     "Low priority. One small effect in one dataset; published effects shrink on replication."),
    (2, "2e", "Interest in and knowledge of the category", "How much the guest knows or cares about wine, beer, world food.",
     1, 0.33, 0.5, ["F2-28", "F2-29", "F2-30"], [("index", "Interest in / knowledge of the category")],
     "Low priority. Helped only for recalled liking of cuisines, and there it was fully replaced by a few of the guest's own ratings."),
    (2, "2f", "Culture and upbringing", "Cuisine of origin, childhood exposure, family.",
     1, 0.33, 0.5, ["F2-27", "F2-20", "F2-21", "F2-18"], [],
     "Not measured here. Published effects are small or about children."),
    (3, "3a", "What they say they like, on a dimension where people split",
     "One or two questions: light or dark roast, dry or sweet, mild or strong.",
     2, 0.67, 0.75, ["F2-31", "F4-11", "F4-13", "F4-14", "F4-28", "F4-15", "F3-08", "F7-06"],
     [("index", "What they say they like (stated preference or ideal)"), ("note", "says")],
     "Highest priority among personal indexes — but only where the list really spans the dimension asked about."),
    (3, "3b", "How much they expect to like it from the description", "The guest's own guess after reading the label or menu line.",
     1, 0.67, 0.75, ["F3-27", "F2-03", "F3-29", "F3-26", "F5-38"],
     [("index", "How much they expect to like it from the label"), ("note", "expected")],
     "Promising but not established: one wine dataset, small lift, range includes zero."),
    (3, "3c", "How often they have the category", "Cups a day, how often they drink wine or eat crisps.",
     1, 0.33, 0.75, ["F7-27", "F2-16", "F2-17", "F2-19"], [("index", "How often they consume the category")],
     "Use only to choose between categories. Within a category it adds nothing once stated preference is known."),
    (4, "4a", "Their own ratings of other items", "A few things this guest has already tasted and scored, compared with guests who scored alike.",
     2, 0.67, 0.5, ["F3-01", "F3-02", "F3-03", "F3-07", "F3-09"], [("tastings",)],
     "High priority where people split; worthless or harmful on lists where they do not. Check the list first."),
    (4, "4b", "Their ratings combined with what the items are", "Learning that this guest likes the acidic ones, the sweet ones.",
     1, 0.33, 0.5, ["F4-30", "F3-17", "F3-18"], [("note", "content")],
     "Secondary. A small lift after many tastings of well-described items."),
    (4, "4c", "A taster sip", "A first sip, before committing to the glass. Strictly this is after tasting.",
     3, 0.67, 0.5, ["F3-29"], [("note", "sip")],
     "The fallback when nothing else is known: the strongest single signal measured, at the cost of pouring a taste."),
    (4, "4d", "They have had this exact item before", "Their own earlier score for the same item.",
     3, 1.0, 0.5, ["F3-22", "F2-32", "F7-26", "F2-19"], [("note", "repeat")],
     "Use whenever it exists. It is the ceiling: nothing predicts a guest better than their own earlier tasting."),
    (5, "5a", "Serving order", "Where in a flight or a meal the item comes.",
     1, 0.33, 1.0, ["F5-35"], [("note", "order")],
     "Negligible for ranking. The first item served scores a little higher."),
    (5, "5b", "Where and with whom", "Restaurant or home, alone or in company, lighting, music.",
     1, 0.67, 1.0, ["F5-02", "F5-29", "F5-28", "F5-26", "F5-30"], [],
     "Not measured here. Published effects move every item together by a fraction of a point, so they change ranking little."),
    (5, "5c", "Hunger, mood, time of day, weather", "The guest's state when they taste.",
     1, 0.33, 0.5, ["F5-31", "F5-33", "F5-32", "F5-34"], [],
     "Not measured here: no open tasting data records it. It sits inside the tasting-to-tasting variation that caps every index."),
    (5, "5d", "What it is paired with", "The dish beside the drink.",
     1, 0.33, 1.0, ["F5-36", "F4-08", "F4-09", "F7-12"], [],
     "Not measured here. The shared-flavour-compound theory holds in some cuisines and reverses in others."),
]

PRIOR_ART = ["F7-01", "F7-07", "F7-03", "F7-05", "F7-08", "F7-09", "F3-20", "F3-21"]


def _evidence():
    rows, verdicts = {}, {}
    for f in sorted(glob.glob(str(ROOT / "evidence" / "F*.json"))):
        for r in json.loads(Path(f).read_text()).get("indexes", []):
            rows[r["id"]] = r
    for f in sorted(glob.glob(str(ROOT / "evidence" / "A*.json"))):
        for v in json.loads(Path(f).read_text())["verdicts"]:
            verdicts[v["claim_id"]] = v
    return rows, verdicts


def _trim(s, n):
    s = " ".join(str(s or "").split())
    return s if len(s) <= n else s[: n - 1].rsplit(" ", 1)[0] + "…"


def _lift(r):
    tag = {"helps": "", "hurts": ", worse than the crowd favourite", "not established": ", not established"}[r["verdict"]]
    return f"{r['lift']:+.3f} [{r['lift_range'][0]:+.3f}, {r['lift_range'][1]:+.3f}]{tag}"


def _notes(s, combo):
    """Measured sentences that are not simple rows of the per-index table."""
    pd = {r["key"]: r for r in s["per_dataset"]}
    ham, cat = s["repeat_tasting"]["ham"], s["repeat_tasting"]["multicat_by_category"]
    crowd = sorted((r["crowd_favourite"]["score"], r["label"]) for r in s["per_dataset"] if r["key"] != "cuisine")
    t = s["typical_narrow_list"]
    cold = s["new_item_nobody_has_rated"]
    cz = s["coffee4_says_vs_tastes"]
    w, fs, pos = s["wine_own_expectation"], s["first_sip_vs_whole_can"], s["serving_position_coffee27"]
    feat = [(r["label"], r["product_features_plus_own_tastings"]) for r in s["per_dataset"] if r["product_features_plus_own_tastings"]]
    lvl = [r["variance_shares"]["person_level"] for r in s["per_dataset"] if r["variance_shares"]]
    c4 = combo["coffee4"]["credit"]["stated"]
    return {
        "repeat": [f"Ham tasted twice by {81} people: the second tasting ranks pairs like the first {ham['retest_concordance']:.3f} "
                   f"[{ham['retest_concordance_ci'][0]:.3f}, {ham['retest_concordance_ci'][1]:.3f}] of the time; correlation {ham['retest_r_within_person']:.2f}.",
                   "Same product tasted twice, correlation of a person's two scores: "
                   + ", ".join(f"{k.lower()} {v['retest_r_same_product']:.2f}" for k, v in cat.items()) + ".",
                   "Share of all score differences that is change from one tasting to the next: "
                   + ", ".join(f"{k.lower()} {v['shares']['tasting_to_tasting_variation']:.0%}" for k, v in cat.items()) + "."],
        "crowd": [f"Score across the 17 tasted datasets: lowest {crowd[0][0]:.3f} ({crowd[0][1]}), highest {crowd[-1][0]:.3f} ({crowd[-1][1]}); "
                  f"median {t['median_crowd_score']:.3f} over the {t['datasets']} separate sets other than the four-style coffee.",
                  "Crowd size (coffee, 4 styles): score with " + ", ".join(f"{k} guests {v['popularity']:.3f}" for k, v in s["crowd_size_coffee4"].items()) + "."],
        "cold": ["New item nobody has rated — score from features alone against the score once the crowd has tasted it: "
                 + "; ".join(f"{k} {v['from_product_features']:.3f} vs {v['if_the_crowd_had_tasted_it']:.3f}" for k, v in cold.items()) + ".",
                 f"Candy (85 items): what it is made of explains {s['candy_item_level']['composition']['r2_cv']:.0%} of which candy the crowd prefers, held out."],
        "price": [f"Candy (85 items, not blind): price explains {s['candy_item_level']['price']['r2_cv']:.0%} of crowd preference, held out. "
                  "No open tasting dataset in this study pairs price with blind liking for wine, beer or spirits."],
        "label": [f"Ham tasted under two origin labels: the label explains {ham['ss_shares']['label']:.1%} of score differences, label-by-ham "
                  f"{ham['ss_shares']['item_x_label']:.1%}, and a person-specific reaction to the label {ham['ss_shares']['person_x_label']:.1%}.",
                  "Wine: showing consumer ratings, expert ratings or nothing beforehand left the accuracy of the drinker's own expectation unchanged: "
                  + ", ".join(f"{k.lower()} {v['concordance']:.3f}" for k, v in w["by_information_group"].items()) + "."],
        "level": [f"Share of all score differences that is just how generous the person is: {min(lvl):.0%} to {max(lvl):.0%} across datasets. "
                  "Lift for ranking: exactly zero, by construction."],
        "says": [f"Coffee, no model: of {cz['Light']['n']} people who said they prefer light roast, {cz['Light']['share_scoring_light_coffees_above_dark']:.1%} "
                 f"scored the light coffees above the dark one blind; of {cz['Dark']['n']} who said dark, {cz['Dark']['share_scoring_light_coffees_above_dark']:.1%} did.",
                 f"Coffee, credit when combined with habits, demographics and two tastings: {c4['lift_credit']:+.3f} "
                 f"[{c4['range'][0]:+.3f}, {c4['range'][1]:+.3f}]; still adds {c4['lift_when_added_last']:+.3f} "
                 f"[{c4['added_last_range'][0]:+.3f}, {c4['added_last_range'][1]:+.3f}] when everything else is already known."],
        "expected": [f"Wine: the drinker's own expectation, used raw, ranks the wines they then tasted {w['vs_tasted']['concordance']:.3f} "
                     f"[{w['vs_tasted']['ci'][0]:.3f}, {w['vs_tasted']['ci'][1]:.3f}]; correlation within a person {w['r_within_person']:.2f}."],
        "content": ["Lift over the crowd favourite at the most tastings available: " + "; ".join(f"{lab}: {_lift(c)}" for lab, c in feat) + "."],
        "sip": [f"Canned lemon cocktail: the first sip ranks whole-can satisfaction {fs['concordance']:.3f} [{fs['ci'][0]:.3f}, {fs['ci'][1]:.3f}], "
                f"against {pd['rtd']['crowd_favourite']['score']:.3f} for the crowd favourite."],
        "order": [f"Coffee, 27 brews: serving position explains {pos['share_of_residual_variance']:.1%} of what person and brew leave over; "
                  f"the first cup scores {pos['mean_residual_by_position']['1']:+.2f} points higher."],
    }


def build() -> dict:
    s = json.loads((RES / "summary.v1.json").read_text())
    combo = json.loads((RES / "combo_results.v1.json").read_text())
    ev, verdicts = _evidence()
    notes = _notes(s, combo)
    entries = []
    for tier, iid, name, what, eff, qual, know, ids, spec, verdict in REGISTER:
        studies = [{"id": i, "finding": _trim(ev[i]["value"] or ev[i]["index_name"], 230), "about": _trim(ev[i]["index_name"], 90),
                    "n": _trim(ev[i]["n"], 60), "source": _trim(ev[i]["citation"], 110), "source_opened": ev[i].get("opened"),
                    "recheck": verdicts.get(i, {}).get("verdict")} for i in ids]
        measured, rows = [], []
        for sp in spec:
            if sp[0] == "index":
                rows += [r for r in s["per_index"] if r["index"] == sp[1]]
            elif sp[0] == "tastings":
                for r in s["per_dataset"]:
                    if r["own_tastings_max"]:
                        rows.append({"label": r["label"], "dataset": r["key"], "model": f"{r['own_tastings_max']['tastings']} tastings",
                                     **{k: r["own_tastings_max"][k] for k in ("lift", "lift_range", "verdict", "score")}})
            else:
                measured += notes[sp[1]]
        helped = [r for r in rows if r["verdict"] == "helps"]
        entries.append({
            "tier": tier, "id": iid, "name": name, "what": what, "verdict": verdict,
            "prior": None if eff is None else {"effect": eff, "evidence": qual, "knowable": know, "weight": round(eff * qual * know, 2)},
            "studies": studies, "measured_rows": rows, "measured_notes": measured,
            "datasets_measured": len(rows), "datasets_where_it_helped": len(helped),
            "largest_lift": max((r["lift"] for r in rows), default=None),
        })
    c4 = combo["coffee4"]
    above = c4["all_indexes_score"] - 0.5
    base = c4["crowd_favourite_score"] - 0.5
    cu = combo["cuisine"]
    cu_above = cu["all_indexes_score"] - 0.5
    weights = {
        "A list where guests split: coffee, 4 styles (tasted blind)": {
            "score_all_indexes": c4["all_indexes_score"],
            "shares_of_everything_above_a_coin_flip": {"crowd favourite": base / above,
                                                       **{k: v["lift_credit"] / above for k, v in c4["credit"].items()}}},
        "A typical list of similar items: median of 14 tasted sets (shares set from the median lift of zero, not measured as a split)": {
            "score_all_indexes": s["typical_narrow_list"]["median_crowd_score"],
            "shares_of_everything_above_a_coin_flip": {"crowd favourite": 1.0, "everything personal": 0.0}},
        "A wide menu: 40 cuisines (recalled liking, not tasted)": {
            "score_all_indexes": cu["all_indexes_score"],
            "shares_of_everything_above_a_coin_flip": {"crowd favourite": (cu["crowd_favourite_score"] - 0.5) / cu_above,
                                                       **{k: v["lift_credit"] / cu_above for k, v in cu["credit"].items()}}},
    }
    n_checked = sum(1 for e in entries for st in e["studies"] if st["recheck"])
    return {"what": "Index register for the liking study. Generated; do not edit.",
            "counts": {"indexes": len(entries), "literature_entries_on_file": len(ev), "claims_rechecked_by_adversary": len(verdicts),
                       "recheck_outcomes": {k: sum(1 for v in verdicts.values() if v["verdict"] == k)
                                            for k in sorted({v["verdict"] for v in verdicts.values()})},
                       "studies_cited_here": sum(len(e["studies"]) for e in entries), "cited_and_rechecked": n_checked},
            "labels": {r["key"]: r["label"] for r in s["per_dataset"]},
            "measured_weights": weights, "credit_split": {k: v for k, v in combo.items() if k not in ("params", "_stamp")},
            "indexes": entries,
            "prior_art": [{"id": i, "about": _trim(ev[i]["index_name"], 110), "finding": _trim(ev[i]["value"] or "nothing published", 160),
                           "recheck": verdicts.get(i, {}).get("verdict")} for i in PRIOR_ART]}


def markdown(R: dict) -> str:
    c = R["counts"]
    L = ["# Index register — what could predict a guest's liking before they taste", "",
         "Generated by `python3.11 -m likinglab.register`. Do not edit by hand; edit the register in `likinglab/register.py`.", "",
         f"{c['indexes']} indexes, from the most general to the most detailed. Behind them: {c['literature_entries_on_file']} literature entries " +
         f"on file in `evidence/`, of which {c['claims_rechecked_by_adversary']} were re-opened at the source by a separate adversarial pass " +
         f"({', '.join(f'{v} {k}' for k, v in c['recheck_outcomes'].items())}). The rest were read once and not independently re-checked. " +
         f"This register cites {c['studies_cited_here']} of them, {c['cited_and_rechecked']} re-checked.", "",
         "**Score** = share of pairs of items, within one person, ranked in the order that person rated them after tasting; 0.50 is a coin flip. " +
         "**Lift** = score minus the score of recommending the crowd favourite, with a 95% range from resampling people.", "",
         "**Prior weight** = effect × evidence × knowable, each graded from the cited studies (grades are this study's reading, shown per index): " +
         "effect on one person's tasted liking 0–3 (" + ", ".join(f"{k} {v}" for k, v in EFFECT.items()) + "); evidence 1.0 tasted liking, large or " +
         "replicated, re-checked · 0.67 tasted but small or single, or sound but on questionnaires · 0.33 questionnaire-only, contested or unverified; " +
         "knowable before tasting in a restaurant 1.0 the system has it · 0.75 one question · 0.5 needs history, an offered taste or a longer profile · 0 no.", "",
         "## 1. Measured weights — how the achievable accuracy splits between indexes", "",
         "Each index's share of everything gained over a coin flip, when all indexes are used together. Shares are a fair split of the credit " +
         "(the average added lift over every order in which the indexes could be switched on).", "",
         "| Situation | Score with everything | " + "Split |", "|---|--:|---|"]
    for k, v in R["measured_weights"].items():
        L.append(f"| {k} | {v['score_all_indexes']:.3f} | " + "; ".join(f"{PLAIN[a]} {b:.0%}" for a, b in v["shares_of_everything_above_a_coin_flip"].items()) + " |")
    L += ["", "## 2. Every index at a glance", "",
          "| # | Index | Knowable before tasting in a restaurant | Prior weight (effect × evidence × knowable) | Measured here: datasets where it helped / measured | Largest lift | Verdict |",
          "|---|---|---|---|---|--:|---|"]
    for e in R["indexes"]:
        p = e["prior"]
        know = "–" if p is None else KNOWABLE[p["knowable"]]
        prior = "–" if p is None else "%.2f (%s × %s × %s)" % (p["weight"], p["effect"], p["evidence"], p["knowable"])
        if e["datasets_measured"]:
            meas = "%d / %d" % (e["datasets_where_it_helped"], e["datasets_measured"])
        else:
            meas = "see detail" if e["measured_notes"] else "not measured"
        big = "–" if e["largest_lift"] is None else "%+.3f" % e["largest_lift"]
        L.append(f"| {e['id']} | {e['name']} | {know} | {prior} | {meas} | {big} | {e['verdict']} |")
    L += ["", "## 3. Credit split wherever a dataset carries more than one index", "",
          "| Dataset | People | Crowd favourite → everything | Index | Credit [range] | Alone | Added last, after all others [range] |", "|---|--:|---|---|---|--:|---|"]
    for k, v in R["credit_split"].items():
        for p, cr in v["credit"].items():
            name = f"{PLAIN[p]} ({v['tastings_used']})" if p == "own tastings" else PLAIN[p]
            L.append(f"| {R['labels'].get(k, k)} | {v['people']} | {v['crowd_favourite_score']:.3f} → {v['all_indexes_score']:.3f} | {name} | "
                     f"{cr['lift_credit']:+.3f} [{cr['range'][0]:+.3f}, {cr['range'][1]:+.3f}] | {cr['lift_alone']:+.3f} | "
                     f"{cr['lift_when_added_last']:+.3f} [{cr['added_last_range'][0]:+.3f}, {cr['added_last_range'][1]:+.3f}] |")
    L += ["", "## 4. Each index in detail"]
    tier = None
    for e in R["indexes"]:
        if e["tier"] != tier:
            tier = e["tier"]
            L += ["", f"### Tier {tier} — {TIERS[tier]}"]
        L += ["", f"#### {e['id']} · {e['name']}", "", f"{e['what']} **Verdict:** {e['verdict']}", ""]
        if e["studies"]:
            L.append("Studies:")
            L += [f"- `{st['id']}` {st['about']} — {st['finding']} (n: {st['n'] or 'not stated'}). {st['source']}"
                  + (f" **Re-checked: {st['recheck']}.**" if st["recheck"] else " Not re-checked.")
                  + ("" if st["source_opened"] in (True, "yes", "true", None) else " Source not opened by the finder.") for st in e["studies"]]
            L.append("")
        if e["measured_rows"] or e["measured_notes"]:
            L.append("Measured in this study:")
            L += [f"- {r['label']}: lift {_lift(r)}" + (f" ({r['model']})" if "tastings" in str(r.get("model", "")) else "") for r in e["measured_rows"]]
            L += [f"- {n}" for n in e["measured_notes"]]
        else:
            L.append("Measured in this study: nothing — no open tasting dataset found carries it.")
    L += ["", "## 5. Systems that claim to do this already", "",
          "| id | What | Published figure | Re-check |", "|---|---|---|---|"]
    L += [f"| `{p['id']}` | {p['about']} | {p['finding']} | {p['recheck'] or 'not re-checked'} |" for p in R["prior_art"]]
    L.append("")
    return "\n".join(L)


def main():
    R = build()
    from . import stamp
    stamp.write(RES / "index_register.v1.json", R, __file__, upstream=[RES / "summary.v1.json", RES / "combo_results.v1.json"])
    (ROOT / "INDEX-REGISTER.md").write_text(markdown(R))
    print("wrote INDEX-REGISTER.md and results/index_register.v1.json;", R["counts"])


if __name__ == "__main__":
    main()
