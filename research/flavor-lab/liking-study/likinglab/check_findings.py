"""FINDINGS.md quotes numbers; this proves each quoted number is what the results say.

For every entry below, the number is recomputed from the committed result files, formatted
the way the document prints it, and the document must contain that exact text. A number
that drifts in the results, or a sentence edited away from them, fails the check.
Reads only committed files (no raw data), so it can run anywhere.

    python3.11 -m likinglab.check_findings      -> exit 1 on any mismatch
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
R = ROOT / "results"


def _f(x: float, nd: int = 3) -> str:
    return f"{x:.{nd}f}"


def _s(x: float, nd: int = 3) -> str:                 # signed, with the document's minus sign
    return f"{x:+.{nd}f}".replace("-", "−")


def _p(x: float, nd: int = 0) -> str:
    return f"{100 * x:.{nd}f}%"


def checks() -> list:
    S = json.loads((R / "summary.v1.json").read_text())
    C = json.loads((R / "combo_results.v1.json").read_text())
    G = json.loads((R / "index_register.v1.json").read_text())
    M = json.loads((ROOT / "data" / "MANIFEST.json").read_text())
    X = json.loads((R / "recount.v1.json").read_text())
    NQ = json.loads((R / "null_questions.v1.json").read_text())["cases"]
    NO = json.loads((R / "null_questions_other.v1.json").read_text())["datasets"]
    ED = json.loads((R / "edge.v1.json").read_text())
    MC = json.loads((R / "mechanism.v1.json").read_text())
    MD = MC["datasets"]
    TR = lambda ds, key: next(v["half_to_half_r"] for k, v in MD[ds]["trait_named"]["properties"].items() if k.startswith(key))
    KN = lambda ds: MD[ds]["known_items"]["by_model_at_own_tastings"][f"content:named@{MD[ds]['known_items']['most_own_tastings']}"]["gain_vs_pop"]
    SH = lambda ds: MD[ds]["known_items"]["shuffled_lift_named_at_most"]["max"]
    JR = lambda ds: MD[ds]["known_items"]["lift_named_guests_and_items"]["range"]
    NW = lambda ds, m: MD[ds]["new_item"]["named"][f"{m}@0"]["concordance"]
    W = ED["who_gains_coffee4"]["roast_level"]
    LC = lambda ds, k: next(r["gain_in_share_with_favourite"] for r in ED["list_choice"][ds]["by_k"] if r["k"] == k)
    CV = json.loads((R / "coverage_results.v1.json").read_text())
    _real = lambda ds, block: CV[ds]["P1"][f"pop+{block}@0"]["gain_vs_pop"]
    cat_habit, m16 = _real("multicat:categories", "habit"), _real("multicat:16 products", "habit+demo")
    beer_tr, guac = _real("beer", "traits"), _real("multicat:Guacamole", "demo")
    D = {d["key"]: d for d in S["per_dataset"]}
    path = {r["stage"]: r for r in S["coffee4_pathway_rank_two_unseen"]}
    cof, cc = D["coffee4"], C["coffee4"]["credit"]
    crowd = [d["crowd_favourite"]["score"] for d in S["per_dataset"]]
    typ = S["typical_narrow_list"]
    sg = S["structure_vs_gain"]
    says = S["coffee4_says_vs_tastes"]
    shuf = S["coffee4_shuffled_data_check"]
    cs = {v["training_guests"]: v["stated_lift"] for v in S["crowd_size_coffee4"].values()}
    csd = {v["training_guests"]: v["stated_lift_sd_across_subsamples"] for v in S["crowd_size_coffee4"].values()}
    MT = S["many_tests"]
    CT = json.loads((R / "coffee_timing.v1.json").read_text())["lifts"]
    cat = S["repeat_tasting"]["multicat_by_category"]
    ham = S["repeat_tasting"]["ham"]
    wine = S["wine_own_expectation"]
    new = S["new_item_nobody_has_rated"]
    feats = [v["from_product_features"] for v in new.values()]
    sets = {k.split(" (")[0] for k in new}
    below = sum(max(v["from_product_features"] for k, v in new.items() if k.startswith(s))
                < max(v["if_the_crowd_had_tasted_it"] for k, v in new.items() if k.startswith(s)) for s in sets)
    w = G["measured_weights"]
    split = next(v for k, v in w.items() if "split" in k)["shares_of_everything_above_a_coin_flip"]
    n = G["counts"]
    rows = S["per_index"]

    def tally(name):
        r = [x for x in rows if x["index"].startswith(name)]
        return f"{sum(x['verdict'] == 'helps' for x in r)} of {len(r)}"

    def best(name):
        return max(x["lift"] for x in rows if x["index"].startswith(name) and x["verdict"] == "helps")

    def verdicts(d):
        return {(d[k] or {}).get("verdict") for k in ("own_tastings_2", "own_tastings_max")}

    up = [d["key"] for d in S["per_dataset"] if "helps" in verdicts(d)]
    down = [d["key"] for d in S["per_dataset"] if "hurts" in verdicts(d)]
    out = [
        # the base and its range
        ("crowd favourite, lowest dataset", _f(min(crowd)) + "–" + _f(max(crowd))),
        ("number of datasets", f"across {len(crowd)} datasets"),
        ("typical list, median crowd score", _f(typ["median_crowd_score"])),
        ("typical list, count", f"median of {typ['datasets']}"),
        ("typical list, median lift from two tastings", "median lift from two of the guest's own tastings is "
         + _s(typ["median_lift_2_tastings"])),
        ("typical list, lift range", "(" + _s(typ["range_lift_2_tastings"][0]) + " to " + _s(typ["range_lift_2_tastings"][1]) + ")"),
        # the splitting list
        ("coffee people", f"{cof['people']:,} people"),
        ("coffee crowd score", "from " + _f(cof["crowd_favourite"]["score"]) + " to " + _f(cof["best_question_before_tasting"]["score"])),
        ("coffee top pick", "rises from " + _f(cof["crowd_favourite"]["top_pick"], 2) + " to "
         + _f(cof["best_question_before_tasting"]["top_pick"], 2)),
        ("coffee stated lift", "Coffee: **" + _s(cof["best_question_before_tasting"]["lift"]) + "**"),
        ("coffee two tastings lift", "Coffee: " + _s(cof["own_tastings_2"]["lift"]) + " from two tastings"),
        ("coffee everything", "everything " + _f(C["coffee4"]["all_indexes_score"]) + ", lift " + _s(C["coffee4"]["total_lift"]["value"])),
        ("credit stated", "| What they say they like | " + _s(cc["stated"]["lift_credit"])),
        ("credit tastings", "| Two own tastings | " + _s(cc["own tastings"]["lift_credit"])),
        ("credit habits", "| How they drink coffee | " + _s(cc["habits"]["lift_credit"])),
        ("credit demographics", "| Who they are | " + _s(cc["demo"]["lift_credit"])),
        ("stated added last", _s(cc["stated"]["lift_when_added_last"]) + " ["),
        ("tastings added last", _s(cc["own tastings"]["lift_when_added_last"]) + " ["),
        ("shares on the splitting list", "| " + " | ".join(_p(split[k]) for k in ("crowd favourite", "stated", "own tastings"))),
        ("shares, other questions", "(habits " + _p(split["habits"]) + ", who they are " + _p(split["demo"]) + ")"),
        ("pathway: who they are", "| Who they are | " + _f(path["+ who they are"]["score"]) + " · " + _f(path["+ who they are"]["top_pick"], 2)),
        ("pathway: habits", "| Their habits in the category | " + _f(path["+ how they drink coffee"]["score"])),
        ("pathway: says + two tastings", _f(path["What they say + two tastings"]["score"]) + " · "
         + _f(path["What they say + two tastings"]["top_pick"], 2)),
        ("pathway: two tastings alone", _f(path["Two own tastings, no questions"]["score"]) + " · "
         + _f(path["Two own tastings, no questions"]["top_pick"], 2)),
        # the recount that shares no code with the pipeline
        ("recount, crowd", "It gives " + _f(X["crowd_favourite_score"]) + " for the crowd favourite (the pipeline: "
         + _f(S["coffee4_stranger_rank_all_four"]["pop@0"]["score"]) + ") and " + _f(X["one_question_score"])),
        ("recount, lift", "a lift of " + _s(X["lift"]) + " (lowest halving " + _s(X["lift_lowest_halving"]) + ", highest\n"
         + _s(X["lift_highest_halving"]) + ")"),
        ("recount, halvings", f"{X['random_halvings']} random\nhalvings"),
        ("pipeline, six questions", "The pipeline's " + _s(S["coffee4_stranger_rank_all_four"]["pop+stated@0"]["lift"]) + " uses six questions"),
        ("one question, share of six", "gives " + _s(X["lift"]) + ", about "
         + str(int(round(10 * X["lift"] / S["coffee4_stranger_rank_all_four"]["pop+stated@0"]["lift"])) * 10) + "% of"),
        ("one question, projection row", "| " + _f(X["one_question_score"]) + " (recount, group averages only)"),
        # why it works
        ("says light, count", f"{says['Light']['n']:,} people who said they prefer light roast, "
         + _p(says["Light"]["share_scoring_light_coffees_above_dark"], 1)),
        ("says dark", f"Of {says['Dark']['n']} who said dark roast, " + _p(says["Dark"]["share_scoring_light_coffees_above_dark"], 1)),
        ("shuffled check, stated preference", "gives " + _s(NQ["pop+stated@0"]["null_mean"]) + " on average and " + _s(NQ["pop+stated@0"]["null_max"]) + " at most for stated preference"),
        ("shuffled check, all questions", "and " + _s(NQ["pop+stated+habits+demo@0"]["null_max"]) + " at most for\nall three kinds of question together"),
        ("shuffled, datasets", "other eleven datasets" if len(NO) == 11 else "MISMATCH dataset count"),
        ("shuffled, categories habit", "(" + _s(cat_habit) + " against a\nshuffled " + _s(NO["multicat:categories"]["blocks"]["habit"]["null_q975"])),
        ("shuffled, 16 products", "(" + _s(m16) + "\nagainst " + _s(NO["multicat:16 products"]["blocks"]["habit+demo"]["null_q975"]) + ")"),
        ("shuffled, beer traits", "(" + _s(beer_tr) + " against a shuffled " + _s(NO["beer"]["blocks"]["traits"]["null_q975"]) + ")"),
        ("shuffled, guacamole", "(" + _s(guac) + " against " + _s(NO["multicat:Guacamole"]["blocks"]["demo"]["null_q975"]) + ")"),
        ("shuffled check", "a lift of " + _s(shuf["null_mean"]) + " on\naverage and " + _s(shuf["null_max"]) + " at most"),
        ("structure, coffee", "The four coffees score " + _s(cof["shared_taste_direction"]["excess_share"])),
        ("structure vs lift, 17 sets", "rank correlation " + _s(sg["all_tasted_sets_2_tastings"]["spearman_rho"], 2) + " over "
         + str(sg["all_tasted_sets_2_tastings"]["datasets"]) + " tasted sets"),
        ("structure vs lift, all tastings", _s(sg["separate_sets_only_max_tastings"]["spearman_rho"], 2) + " when each set uses all"),
        ("crowd size 40 and 80", _s(cs[40], 2) + " with 40–80 past guests" if _s(cs[40], 2) == _s(cs[80], 2) else "MISMATCH 40 vs 80"),
        ("crowd size 160-320", _s(cs[160], 2) + " to " + _s(cs[320], 2) + " with 160–320"),
        ("crowd size 640 upward", _s(min(v for k, v in cs.items() if k >= 640), 2) + " to " + _s(max(v for k, v in cs.items() if k >= 640), 2) + " from 640 upward"),
        ("crowd size, spread", "with 40 guests the lift differs by\n   " + _f(csd[40], 2) + " from one crowd to the next, with 320 by " + _f(csd[320], 2)),
        ("many tests, counts", f"{MT['tests']} distinct lifts were tested"),
        ("many tests, nominal", f"{MT['nominal']} have a range that excludes zero. {MT['survive_bh']} survive the lenient"),
        ("many tests, strict", f"and {MT['survive_holm']} the strict one (Holm)"),
        ("many tests, strict datasets", "three datasets" if MT["datasets_with_a_holm_survivor"] == ["coffee4", "cuisine", "multicat:16 products"] else "MISMATCH holm datasets"),
        ("coffee habits, before and after tasting", "before-tasting questions alone give " + _s(CT["habits_before"]["lift"]) + ", its after-tasting questions " + _s(CT["habits_after"]["lift"])),
        ("variation between tastings, range", "(" + _p(min(c["ranges"]["shares"]["tasting_to_tasting_variation"][0] for c in cat.values())).rstrip("%") + "–"
         + _p(max(c["ranges"]["shares"]["tasting_to_tasting_variation"][1] for c in cat.values())) + " allowing for sampling error)"),
        ("crisps, upper bound", "at most " + _p(cat["Crisp"]["ranges"]["stable_fraction_unclipped"][1]) + " of the personal part"),
        # the ceiling
        ("variation between tastings", _p(min(c["shares"]["tasting_to_tasting_variation"] for c in cat.values())).rstrip("%") + "–"
         + _p(max(c["shares"]["tasting_to_tasting_variation"] for c in cat.values()))),
        ("crisps, stable taste", "| Crisps | " + " | ".join(_p(cat["Crisp"]["shares"][k]) for k in
                                                           ("person_level", "product_popularity", "stable_personal_taste", "tasting_to_tasting_variation"))),
        ("chocolate budget", "| Chocolate | " + " | ".join(_p(cat["Chocolate"]["shares"][k]) for k in
                                                          ("person_level", "product_popularity", "stable_personal_taste", "tasting_to_tasting_variation"))),
        ("ham repeat", "Same ham twice: " + _f(ham["retest_concordance"])),
        ("ham label", "label explains " + _p(ham["ss_shares"]["label"], 1) + " of scores, person-by-label " + _p(ham["ss_shares"]["person_x_label"], 1)),
        ("first sip", "First sip ranks the whole can at " + _f(S["first_sip_vs_whole_can"]["concordance"])),
        *[(f"edge roast {k}", f"| {k} | {W[k]['people']} | {_f(W[k]['crowd_favourite_score'])} | {_f(W[k]['with_question_score'])} |")
          for k in ("Dark", "Medium", "Light")],
        ("edge share below a coin flip", "Those two groups are " + _p(ED["who_gains_summary"]["share"]) + " of the guests who answered"),
        ("edge shuffled", "was " + _f(max(v["highest"] for v in ED["who_gains_coffee4"]["shuffled_scores_crowd_favourite_by_roast_answer"].values())) + ")"),
        ("edge list chocolate", "six chocolates (2 items: " + _s(LC("chocolate", 2)) + "), guacamole (" + _s(LC("multicat:Guacamole", 2)) + ")"),
        ("edge list 16", "(2 items: " + _s(LC("multicat:16 products", 2)) + "; 3 items: " + _s(LC("multicat:16 products", 3)) + ")"),
        ("edge list ham", "ham with 3 items (" + _s(LC("ham", 3)) + ")"),
        ("mech acid", "acidity in apples** (half-to-half " + _f(TR("apple", "acid")) + ")"),
        ("mech sweet", "Sweetness in apples (" + _f(TR("apple", "sweet")) + ")"),
        ("mech others", "Coffee strength (" + _f(TR("coffee27", "strength")) + "), cocktail sweetness (" + _f(TR("cocktail", "sweet")) + ")"),
        ("mech axes", "divided by the " + str(MC["trait_summary"]["named_axes_tested"]) + " named axes tested"),
        ("mech one trait", "**One passes" if MC["trait_summary"]["traits"] == ["apple: acid"] else "TRAITS CHANGED"),
        ("mech chocolate", "Six chocolates cannot be tested" if "not_testable" in MD["chocolate"]["trait_named"] else "CHOCOLATE CHANGED"),
        ("mech known", "apples " + _s(KN("apple")) + ", chocolates " + _s(KN("chocolate")) + ", coffee " + _s(KN("coffee27")) + ",\ncocktails " + _s(KN("cocktail"))),
        ("mech shuffled floor", "the highest of 40 shuffles was " + _s(SH("apple")) + ", " + _s(SH("chocolate")) + " and " + _s(SH("coffee27"))),
        ("mech item ranges", "apples " + _s(JR("apple")[0]) + " to " + _s(JR("apple")[1]) + ", chocolates " + _s(JR("chocolate")[0]) + " to " + _s(JR("chocolate")[1]) + ", coffee\n"
         + _s(JR("coffee27")[0]) + " to " + _s(JR("coffee27")[1])),
        ("mech shuffles", "40 shuffles" if all(MD[d]["known_items"]["shuffled_lift_named_at_most"]["shuffles"] == 40 and MD[d]["known_items"]["shuffled_lift_named_at_most"]["share_of_shuffles_at_or_above"] == 0 for d in ("apple", "chocolate", "coffee27")) else "SHUFFLES CHANGED"),
        ("mech new cocktail", _f(NW("cocktail (recipe)", "feat_mean")) + ", against " + _f(NW("cocktail (recipe)", "others_mean")) + " once the crowd has tasted it"),
        ("mech new apple", "profile: " + _f(NW("apple", "feat_mean")) + " against\n" + _f(NW("apple", "others_mean"))),
        ("mech new coffee", "measurements: " + _f(NW("coffee27", "feat_mean")) + " against " + _f(NW("coffee27", "others_mean"))),
        # single measurements
        ("taster sip, projection row", "| " + _f(S["first_sip_vs_whole_can"]["concordance"]) + ", on five canned cocktails where the crowd favourite scores "
         + _f(D["rtd"]["crowd_favourite"]["score"])),
        ("same item, projection row", "| " + _f(ham["retest_concordance"]) + ", on four hams tasted twice"),
        ("wine expectation", "on " + _p(wine["vs_tasted"]["concordance"], 1) + " of pairs"),
        ("wine information groups", "(" + _f(wine["by_information_group"]["Consumer rating information"]["concordance"]) + " and "
         + _f(wine["by_information_group"]["Expert rating information"]["concordance"]) + ", against "
         + _f(wine["by_information_group"]["No rating information"]["concordance"])),
        ("serving order", _p(S["serving_position_coffee27"]["share_of_residual_variance"], 1) + " of leftover differences"),
        ("candy composition", "(candy: " + _p(S["candy_item_level"]["composition"]["r2_cv"]) + " of it)"),
        ("new item, features alone", "features alone score " + _f(min(feats)) + "–" + _f(max(feats))),
        ("new item, below the crowd", f"in {below} of {len(sets)} sets"),
        # the wide menu
        ("cuisines, final score", "| " + _f(C["cuisine"]["all_indexes_score"]) + " | " + _p(next(v for k, v in w.items() if "cuisines" in k)
                                                                                         ["shares_of_everything_above_a_coin_flip"]["crowd favourite"])),
        ("cuisines, eight ratings", "Eight own ratings " + _s(D["cuisine"]["own_tastings_max"]["lift"])),
        # how often each index helped
        ("who they are, tests", "Helps in " + tally("Who they are") + " tests, at most " + _s(best("Who they are"))),
        ("habits, tests", "Helps in " + tally("How often they consume") + ", at most " + _s(best("How often they consume"))),
        ("interest, tests", "| " + tally("Interest in") + "; made wine predictions worse"),
        ("own tastings, datasets", f"It helped in {len(up)} of {len(crowd)} datasets, did nothing\n  measurable in {len(crowd) - len(up) - len(down)}"),
        ("own tastings, worse", f"favourite in {len(down)} (carrots, fruit-juice blends)"),
        # the inventory and the downloads
        ("index count", f"{n['indexes']} indexes were inventoried"),
        ("literature counts", f"{n['literature_entries_on_file']} literature entries on file, {n['studies_cited_here']} studies cited, "
         f"{n['cited_and_rechecked']} of those re-checked"),
        ("adversary outcomes", f"{n['claims_rechecked_by_adversary']} of {n['literature_entries_on_file']} entries were re-checked by the adversarial pass "
         f"({n['recheck_outcomes']['confirmed']} confirmed, {n['recheck_outcomes']['corrected']} corrected"),
        ("datasets downloaded", f"{len(M['datasets'])} public research datasets, {M['total_bytes_on_disk'] / 1e6:.1f} MB"),
    ]
    return out


def _floor_problems(node, ctx) -> list[str]:
    """Every floor block, at any depth, must sit under a result with the SAME repeat count and pair set."""
    out = []
    if isinstance(node, dict):
        for k, v in node.items():
            if (k == "result" or k.endswith("_result")) and isinstance(v, dict) and "repeats" in v:
                ctx = v
        if node.get("_floor"):
            if ctx is None:
                out.append("floor block with no result beside or above it")
            elif node.get("repeats_per_shuffle") != ctx.get("repeats"):
                out.append(f"floor repeats {node.get('repeats_per_shuffle')} differ from result repeats {ctx.get('repeats')}")
            elif node.get("pair_set") != ctx.get("pair_set"):
                out.append("floor pair set differs from result pair set")
        for k, v in node.items():
            if k != "_stamp":
                out += _floor_problems(v, ctx)
    return out


def harness_checks() -> tuple[list[str], int, int]:
    """Stamp and floor guards (ADR 0413). Returns (problems, files_stamped, files_total) so a
    results folder with no stamps reads as UNCOVERED, never as healthy."""
    try:
        from . import stamp
    except ImportError:  # the claims guard runs this file as a bare script (python3 -I path)
        import importlib.util
        sp = importlib.util.spec_from_file_location("_stamp", Path(__file__).resolve().parent / "stamp.py")
        stamp = importlib.util.module_from_spec(sp); sp.loader.exec_module(stamp)
    problems, stamped, files = [], 0, sorted(R.glob("*.json"))
    for f in files:
        d = json.loads(f.read_text())
        if isinstance(d, dict) and "_stamp" in d:
            stamped += 1
            problems += [f"{f.name}: stale input {s}" for s in stamp.stale(f)]
        problems += [f"{f.name}: {m}" for m in _floor_problems(d, None)]
    return problems, stamped, len(files)


def main() -> int:
    text = (ROOT / "FINDINGS.md").read_text()
    bad = [(name, want) for name, want in checks() if want not in text]
    probs, stamped, total = harness_checks()
    for pr in probs:
        print(f"HARNESS   {pr}")
    print(f"harness check: {stamped} of {total} results files stamped; {len(probs)} problems"
          + ("  (UNCOVERED: none stamped yet)" if stamped == 0 else ""))
    bad += [(pr, "") for pr in probs]
    for name, want in bad:
        print(f"MISMATCH  {name}: the results say {want!r}, FINDINGS.md does not")
    print(f"findings check: {len(checks()) - len(bad)} of {len(checks())} quoted numbers match the results")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
