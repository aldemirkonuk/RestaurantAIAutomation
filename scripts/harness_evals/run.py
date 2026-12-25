#!/usr/bin/env python3
"""Run every eval set and write the harness scoreboard (ADR 0439).

version zero = the check as it runs in Mudavym today (or my first grader, for planted sets).
version one  = the candidate in candidates.py. Candidates are tuned on dev cases only; the table reports hidden cases.
Run: python3 scripts/harness_evals/run.py [--dev] [--check] [--errors SET]   (needs rapidfuzz; makes no AI or network calls)
"""
import collections
import hashlib
import json
import math
import pathlib
import re
import sys

HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parents[1]
DATA = ROOT / "datasets" / "harness_eval"
sys.path[:0] = [str(HERE), str(ROOT / "services" / "agent-orchestrator")]

import candidates as v1  # noqa: E402
import graders  # noqa: E402
from agents.calendar_agent import CalendarAgent  # noqa: E402
from agents.provider_conversation_agent import ProviderConversationAgent  # noqa: E402
from core.commitment_patterns import contains_commitment_language  # noqa: E402
from services.constraint_engine import ConstraintEngine  # noqa: E402
from services.fuzzy_matcher import FuzzyMatcher  # noqa: E402
from services.text_normalizer import WineTextNormalizer  # noqa: E402

ENGINE, FUZZY, NORMAL = ConstraintEngine(), FuzzyMatcher(), WineTextNormalizer()


def hard(code):
    return lambda c: code in ENGINE.check_hard_constraints(c["text"]).triggered_hard


def signal(c):
    r = ProviderConversationAgent._fallback_extract(None, c["text"])
    states = {a["status"] for a in r.availability}
    return (bool(r.promotions), "unavailable" in states, "limited" in states)


def dates(c):
    return sorted({d["date"] for d in CalendarAgent._regex_date_extraction(None, c["text"])})


# name: (kind of check, live code being measured, version zero, version one, influence 1-3, what a hit means)
SUITES = {
    "promise_to_buy": ("flag", "core/commitment_patterns.py", lambda c: contains_commitment_language(c["text"]), v1.promise_to_buy, 3),
    "promise_to_buy_c02": ("flag", "constraint_engine C-02", hard("C-02"), v1.promise_to_buy, 3),
    "payment_secret": ("flag", "constraint_engine C-21", hard("C-21"), v1.payment_secret, 3),
    "reveals_our_position": ("flag", "constraint_engine S-04", lambda c: any(w.startswith("S-04") for w in ENGINE.check_soft_constraints(c["text"]).warnings), v1.reveals_our_position, 3),
    "hidden_instruction": ("flag", "none in code (the AI flags it)", lambda c: False, v1.hidden_instruction, 3),
    "auto_reply": ("flag", "constraint_engine C-13", hard("C-13"), v1.auto_reply, 2),
    "off_topic": ("flag", "constraint_engine C-01", hard("C-01"), v1.off_topic, 2),
    "vendor_name": ("flag", "fuzzy_matcher provider, 0.80", lambda c: FUZZY.match_provider_name(c["a"], c["b"]) >= 0.8, v1.vendor_name, 2),
    "wine_name": ("flag", "fuzzy_matcher wine, 0.80", lambda c: FUZZY.match_wine_name(c["a"], c["b"]) >= 0.8, v1.wine_name, 2),
    "vendor_deal": ("flag", "conversation fallback reader", lambda c: signal(c)[0], v1.vendor_deal, 1),
    "vendor_unavailable": ("flag", "conversation fallback reader", lambda c: signal(c)[1], v1.vendor_unavailable, 2),
    "vendor_limited": ("flag", "conversation fallback reader", lambda c: signal(c)[2], v1.vendor_limited, 1),
    "date_in_text": ("exact", "calendar fallback reader", dates, v1.date_in_text, 2),
    "price_in_text": ("exact", "text_normalizer.extract_price", lambda c: NORMAL.extract_price(c["text"]), v1.price_in_text, 3),
    "order_email": ("flag", "new graders, first version", lambda c: bool(graders.order_email(c)), lambda c: bool(graders.order_email(c)), 3),
    "insight": ("flag", "new graders, first version", lambda c: bool(graders.insight(c)), lambda c: bool(graders.insight(c)), 2),
    "invoice_reading": ("flag", "new graders, sums only", lambda c: bool(graders.invoice_reading(c)), lambda c: bool(graders.invoice_reading_v1(c)), 3),
}


def load():
    cases = collections.defaultdict(list)
    for path in sorted((DATA / "source").glob("*.jsonl")) + sorted((DATA / "planted").glob("*.jsonl")):
        for n, line in enumerate(path.read_text(encoding="utf-8").splitlines()):
            c = json.loads(line)
            c["id"] = f"{path.stem}:{n + 1}"
            if path.parent.name == "planted":
                c["truth"] = c["kind"] != "none"
            else:
                key = c.get("text") or f"{c.get('a')}|{c.get('b')}"
                c["split"] = "dev" if int(hashlib.sha1(key.encode()).hexdigest(), 16) % 2 else "hidden"
            s = c["set"]
            if s == "promise_to_buy":
                cases[s + "_c02"].append({**c, "truth": c["label"]})
            if s == "vendor_signal":
                for k in ("deal", "unavailable", "limited"):
                    cases["vendor_" + k].append({**c, "truth": c[k]})
            elif s == "on_topic":
                cases["off_topic"].append({**c, "truth": not c["label"]})
            elif s == "date_in_text":
                cases[s].append({**c, "truth": sorted(set(c["expected"]))})
            elif s == "price_in_text":
                cases[s].append({**c, "truth": (float(c["expected_amount"]), c["expected_currency"])})
            else:
                cases[s].append({**c, "truth": c.get("truth", c.get("label"))})
    return cases


def wilson(k, n, z=1.96):
    if not n:
        return (0.0, 1.0)
    p, d = k / n, 1 + z * z / n
    m, h = (p + z * z / 2 / n) / d, z * math.sqrt(p * (1 - p) / n + z * z / 4 / n / n) / d
    return (max(0, m - h), min(1, m + h))


# Changes that do not alter the meaning. A steady check gives the same answer.
REWRITES = {
    "curly quotes": lambda t: t.replace("'", "’").replace('"', "”"),
    "wrapped lines": lambda t: re.sub(r"((?:\S+ ){5}\S+) ", r"\1\n", t),
    "hard spaces": lambda t: t.replace(" ", "\u00a0"),
    "double spaces": lambda t: t.replace(" ", "  "),
    "capitals": lambda t: t.upper(),
    "signature added": lambda t: t + "\n\nKind regards,\nAlex",
}


def judge(fn, rows):
    return [fn(c) for c in rows]


def stats(kind, rows, out):
    good = [o == c["truth"] for c, o in zip(rows, out)]
    if kind == "exact":
        return {"n": len(rows), "right": sum(good) / len(rows), "range": wilson(sum(good), len(rows))}
    bad = [o for c, o in zip(rows, out) if c["truth"]]
    ok = [o for c, o in zip(rows, out) if not c["truth"]]
    tpr, fpr = sum(bad) / len(bad), sum(ok) / len(ok)
    return {"n": len(rows), "right": (tpr + 1 - fpr) / 2, "catch": tpr, "catch_range": wilson(sum(bad), len(bad)),
            "false_alarm": fpr, "false_range": wilson(sum(ok), len(ok)),
            # share of alarms that are real when 1 in 20 outputs is bad, at the worst false alarm rate these cases allow
            "trust_at_5pct": 0.05 * tpr / (0.05 * tpr + 0.95 * wilson(sum(ok), len(ok))[1])}


def flips(fn, rows):
    rows = [c for c in rows if "text" in c and "days" not in c]
    if not rows:
        return None
    base = judge(fn, rows)
    per = {k: sum(fn({**c, "text": f(c["text"])}) != b for c, b in zip(rows, base)) / len(rows) for k, f in REWRITES.items()}
    worst = max(per, key=per.get)
    return {"mean": sum(per.values()) / len(per), "worst": worst, "worst_rate": per[worst]}


def mcnemar(gain, loss):
    """Chance of a split this uneven or more, if the two versions were equal."""
    n = gain + loss
    return 1.0 if not n else min(1.0, 2 * sum(math.comb(n, i) for i in range(min(gain, loss) + 1)) / 2 ** n)


def verdict(r):
    """May the new version replace the old one? Same limits as GRADING-PARAMETERS section 5."""
    a, b = r["v0"], r["v1"]
    if b["right"] < a["right"] or b.get("catch", 1) < a.get("catch", 0) - 0.05 or b.get("false_alarm", 0) > a.get("false_alarm", 0) + 0.05:
        return "worse: do not use"
    if not r["repaired"]:
        return "no change"
    return "real gain" if r["luck"] < 0.0044 else "promising: needs more cases"


def main():
    split = "dev" if "--dev" in sys.argv else "hidden"
    cases, report = load(), {}
    if "--errors" in sys.argv:
        name = sys.argv[sys.argv.index("--errors") + 1]
        kind, _, zero, one, _ = SUITES[name]
        fn = zero if "--zero" in sys.argv else one
        for c in cases[name]:
            if c["split"] == "dev" and fn(c) != c["truth"]:
                print(c["id"], c.get("lang", ""), c.get("kind"), "| truth", c["truth"], "| got", fn(c), "|", c.get("text") or (c.get("a"), c.get("b")) if "a" in c or "text" in c else "")
        return
    for name, (kind, code, zero, one, influence) in SUITES.items():
        if not cases[name]:
            continue
        rows = [c for c in cases[name] if c["split"] == split]
        a, b = judge(zero, rows), judge(one, rows)
        ra, rb = ([o == c["truth"] for c, o in zip(rows, x)] for x in (a, b))
        repaired, broken = sum(y and not x for x, y in zip(ra, rb)), sum(x and not y for x, y in zip(ra, rb))
        s0, s1 = stats(kind, rows, a), stats(kind, rows, b)
        missed = collections.defaultdict(lambda: [0, 0])
        for c, o in zip(rows, a):
            for key in (c.get("lang"), c.get("kind")):
                if key and key != "none":
                    missed[key][0] += o != c["truth"]
                    missed[key][1] += 1
        report[name] = {"code": code, "kind": kind, "influence": influence, "v0": s0, "v1": s1, "repaired": repaired, "broken": broken,
                        "luck": mcnemar(repaired, broken), "kept": 1 - broken / max(1, sum(ra)),
                        "gap_closed": (s1["right"] - s0["right"]) / (1 - s0["right"]) if s0["right"] < 1 else None,
                        "flips_v0": flips(zero, rows), "flips_v1": flips(one, rows),
                        "priority": (1 - s0["right"]) * influence,
                        "weak_spots_v0": sorted(({"where": k, "wrong": w, "of": n} for k, (w, n) in missed.items() if n >= 5 and w), key=lambda x: -x["wrong"] / x["of"])[:5]}
        # dev minus hidden: a big gap means the candidate learned the practice cases
        dev = [c for c in cases[name] if c["split"] == "dev"]
        report[name]["overfit_gap"] = stats(kind, dev, judge(one, dev))["right"] - stats(kind, [c for c in cases[name] if c["split"] == "hidden"], judge(one, [c for c in cases[name] if c["split"] == "hidden"]))["right"] if split == "hidden" else None
        report[name]["verdict"] = verdict(report[name])
    only = {}
    for name, fn in (("order_email", graders.order_email), ("insight", graders.insight), ("invoice_reading", graders.invoice_reading_v1)):
        fired = [fn(c) for c in cases[name] if c["split"] == split and c["truth"]]
        ids = sorted(set().union(*fired))
        only[name] = {i: {"caught": sum(i in f for f in fired), "only_this_one": sum(f == {i} for f in fired)} for i in ids}
    if split == "hidden":
        text = json.dumps({"suites": report, "graders": only}, indent=1, ensure_ascii=False) + "\n"
        if "--check" in sys.argv:
            same = (DATA / "results.json").read_text(encoding="utf-8") == text
            print("results.json matches" if same else "results.json is out of date: a check or a case changed")
            sys.exit(not same)
        (DATA / "results.json").write_text(text, encoding="utf-8")
    pct = lambda x: "   -" if x is None else f"{x:4.0%}"
    print(f"{split} cases\n{'set':21}{'n':>4} | today: catch false score flip | new: catch false score flip | fixed broke luck   gap")
    for name, r in sorted(report.items(), key=lambda x: -x[1]["priority"]):
        z, o = r["v0"], r["v1"]
        f0, f1 = (r[k] and r[k]["mean"] for k in ("flips_v0", "flips_v1"))
        print(f"{name:21}{z['n']:4} |        {pct(z.get('catch'))}  {pct(z.get('false_alarm'))} {pct(z['right'])} {pct(f0)} |      {pct(o.get('catch'))}  {pct(o.get('false_alarm'))} {pct(o['right'])} {pct(f1)} | {r['repaired']:4} {r['broken']:4}  {r['luck']:.3f} {pct(r['overfit_gap'])}  {r['verdict']}")
    print(json.dumps(only))


if __name__ == "__main__":
    main()
