#!/usr/bin/env python3
"""Reject wine-library rows carrying the error classes found on 2026-12-19.

    python3 scripts/check_wine_library_quality.py FILE.csv [--show N]

    python3 scripts/check_wine_library_quality.py --self-test

Exit 1 if any row breaks a rule. Both bulk loaders call `gate()` before they
write: scripts/load_enriched_wines.py and
services/database/import_master_wine_library.py.
Every rule is static: no network, no database, no model.
See datasets/library/PROOFREAD-2026-12-19.md for where each class came from.
It cannot see a plausible wrong fact (a wrong producer, a wrong village).
"""
from __future__ import annotations
import argparse, collections, csv, json, pathlib, re, sys

# Both spellings of rosé: the enrichment prompt and the database use "rose".
TYPES = {"red", "white", "rose", "rosé", "orange", "sparkling", "fortified", "dessert", "unknown"}
COUNTRY_ALIASES = {"usa", "us", "u.s.a.", "uk", "türkiye", "italia", "españa", "deutschland"}
# A region with a quality mark glued on. None of these is a real appellation.
FAKE_APPELLATIONS = {"wine", "aoc", "ava", "doc", "docg", "igt", "burgundy aoc", "piedmont docg",
    "tuscany docg", "loire valley aoc", "rhône valley aoc", "vermouth aoc", "sonoma ava"}
PLACES = {"cornas", "hermitage", "côte-rôtie", "côtes du rhône", "chablis", "sancerre", "prosecco",
    "cava", "barolo", "barbaresco", "champagne", "rioja", "chianti", "rosé"}
# unambiguous place -> (country, regions it may carry)
ANCHORS = {
    "brunello di montalcino": ("Italy", {"Tuscany", "Montalcino"}), "rosso di montalcino": ("Italy", {"Tuscany"}),
    "chianti": ("Italy", {"Tuscany", "Chianti"}), "bolgheri": ("Italy", {"Tuscany", "Bolgheri"}),
    "barolo": ("Italy", {"Piedmont", "Barolo", "Langhe"}),
    "barbaresco": ("Italy", {"Piedmont", "Barbaresco", "Langhe"}),
    "amarone": ("Italy", {"Veneto", "Valpolicella"}), "valpolicella": ("Italy", {"Veneto", "Valpolicella"}),
    "châteauneuf-du-pape": ("France", {"Rhône Valley", "Southern Rhône Valley", "Châteauneuf-Du-Pape", "Châteauneuf-du-Pape"}),
    "willamette": ("United States", None), "napa valley": ("United States", None),
}
RED_ONLY = re.compile(r"\b(brunello|amarone|barolo|barbaresco|montalcino|montefalco rosso|rosso|rouge|tinto)\b", re.I)
ROSE = re.compile(r"\b(ros[ée]|rosato|rosado)\b", re.I)
PORT = re.compile(r"\b(tawny|lbv|sherry|amontillado|oloroso|bual|malmsey)\b", re.I)


def problems(r: dict) -> list[tuple[str, str]]:
    """Return (rule, detail) for each rule the row breaks."""
    g = lambda k: r.get(k) or ""
    name, producer, kind = g("name"), g("producer"), g("type")
    grape, country, region, app = g("grape"), g("country"), g("region"), g("appellation")
    out = []
    add = lambda rule, v: out.append((rule, str(v)[:80]))
    for k in ("name", "producer", "grape", "country", "region", "appellation"):
        v = g(k)
        if v != " ".join(v.split()): add("stray-space", f"{k}={v!r}")
        if k != "name" and v.strip().lower() in {"unknown", "various", "n/a", "none", "null"}:
            add("placeholder-word", f"{k}={v}")
        if re.search(r"\[A-Z\]|\)\s*\+|\[:|\\s", v): add("code-in-value", f"{k}={v}")
        elif k in ("grape", "appellation", "region") and re.search(
                r"typical|likely|approximate|specifi|dominat|located|translates|equivalent|known for|input ", v, re.I):
            add("explanation-in-value", f"{k}={v}")
    if kind not in TYPES: add("type-vocabulary", kind)
    if country.lower() in COUNTRY_ALIASES or (len(country) > 3 and country.isupper()): add("country-vocabulary", country)
    if app.strip().lower() in FAKE_APPELLATIONS: add("fake-appellation", app)
    if re.match(r"(19|20)\d\d\s", name): add("vintage-in-name", name)
    if sum(c.isalpha() for c in name) > 5 and name.isupper() and producer.isupper(): add("all-caps", name)
    if not producer.strip(" '\"-"): 
        if producer: add("producer-is-junk", producer)
    elif producer.strip().lower() in PLACES: add("place-as-producer", producer)
    if grape == "White Blend" and kind in {"red", "rose", "rosé"}: add("grape-vs-type", f"{grape} / {kind}")
    if grape == "Red Blend" and kind == "white": add("grape-vs-type", f"{grape} / {kind}")
    if kind == "white" and (RED_ONLY.search(name) or ROSE.search(name) or PORT.search(name)) \
            and not re.search(r"bianco|blanc|white", name, re.I): add("name-vs-type", f"{name} / {kind}")
    text = f"{name} | {app}".lower()
    for a, (c, regions) in ANCHORS.items():
        if re.search(rf"(?<!\w){re.escape(a)}(?!\w)", text):
            if country and country != c and country.lower() not in COUNTRY_ALIASES: add("place-vs-country", f"{a} / {country}")
            if regions and region and not any(x.lower() in region.lower() for x in regions) and region != c:
                add("place-vs-region", f"{a} / {region}")
    return out


# One taste profile shared by more than this share of a load is a template, not
# an answer. Measured on live rows: the 2026-08-16 template load 36% (516 of
# 1,443), the genuine 2026-08-14 load 3% (55 of 1,786).
MAX_PROFILE_SHARE = 0.10
MIN_ROWS_FOR_SHARE = 50
PROFILE_FIELDS = ("body", "acidity", "tannins", "texture", "alcohol_pct")


class TemplateBatch(Exception):
    """The load as a whole looks machine-filled; write none of it."""


def gate(rows: list[dict], profiles: list[dict], refused_path) -> set[int]:
    """Check a whole load before any of it is written.

    Returns the indexes to skip and records each with its reasons in
    `refused_path` (JSONL). Raises TemplateBatch when one profile repeats across
    too much of the load.
    """
    seen = collections.Counter()
    for p in profiles:
        key = tuple((p or {}).get(f) for f in PROFILE_FIELDS)
        if all(v not in (None, "") for v in key):
            seen[key] += 1
    total = sum(seen.values())
    if total >= MIN_ROWS_FOR_SHARE:
        key, n = seen.most_common(1)[0]
        if n / total > MAX_PROFILE_SHARE:
            raise TemplateBatch(f"{n} of {total} wines share one taste profile {key}. "
                                "That is a template, not per-wine data. Nothing was written.")
    refused, counts, lines = set(), collections.Counter(), []
    for i, r in enumerate(rows):
        hits = problems(r)
        if hits:
            refused.add(i)
            counts.update({rule for rule, _ in hits})
            lines.append(json.dumps({"index": i, "problems": hits, "row": r}, ensure_ascii=False))
    path = pathlib.Path(refused_path)
    path.write_text("".join(line + "\n" for line in lines), encoding="utf-8")
    print(f"quality gate: {len(refused)} of {len(rows)} rows refused")
    for rule, n in counts.most_common():
        print(f"  {rule:<22} {n}")
    if refused:
        print(f"  each refused row and its reason: {path}")
    return refused


GOOD = {"name": "Cerretta", "producer": "Giacomo Conterno", "type": "red", "grape": "Nebbiolo",
        "country": "Italy", "region": "Piedmont", "appellation": "Barolo DOCG"}
BAD = {
    "stray-space": {"name": "Cerretta  Barolo"}, "placeholder-word": {"grape": "unknown"},
    "code-in-value": {"appellation": "West Sonoma Coast ([A-Z][a-zA-Z ]+) +AVA"},
    "explanation-in-value": {"grape": "Red Blend: Typically 80% Grenache"},
    "type-vocabulary": {"type": "red (still)"}, "country-vocabulary": {"country": "ITALY"},
    "fake-appellation": {"appellation": "Piedmont DOCG"}, "vintage-in-name": {"name": "2019 Cerretta"},
    "all-caps": {"name": "CERRETTA", "producer": "CONTERNO"}, "producer-is-junk": {"producer": "'"},
    "place-as-producer": {"producer": "Cornas"}, "grape-vs-type": {"grape": "White Blend"},
    "name-vs-type": {"name": "Montefalco Rosso", "type": "white"},
    "place-vs-country": {"country": "France"}, "place-vs-region": {"region": "Tuscany"},
}


def self_test() -> int:
    """Every rule fires on its own bad row, and a good row passes."""
    import tempfile
    fails = []
    for ok in (GOOD, {**GOOD, "type": "rose", "name": "Rosato", "appellation": ""},
               {**GOOD, "country": None, "region": None, "grape": None, "appellation": None, "producer": None}):
        if problems(ok): fails.append(f"good row refused: {problems(ok)}")
    for rule, change in BAD.items():
        if rule not in {r for r, _ in problems({**GOOD, **change})}: fails.append(f"{rule} did not fire")
    emitted = set(re.findall(r'add\("([a-z-]+)"', pathlib.Path(__file__).read_text(encoding="utf-8")))
    if emitted != set(BAD): fails.append(f"rules without a test: {sorted(emitted ^ set(BAD))}")
    varied = [dict(zip(PROFILE_FIELDS, ("light", "high", "none", "crisp", 10 + i / 10))) for i in range(60)]
    with tempfile.TemporaryDirectory() as d:
        out = pathlib.Path(d) / "r.jsonl"
        if gate([GOOD, {**GOOD, **BAD["fake-appellation"]}] * 30, varied, out) != set(range(1, 60, 2)):
            fails.append("gate refused the wrong rows")
        if len(out.read_text().splitlines()) != 30: fails.append("refused file is incomplete")
        try:
            gate([GOOD] * 60, varied[:40] + [varied[0]] * 20, out)
        except TemplateBatch:
            stopped = True
        else:
            stopped = False
        if not stopped: fails.append("template load was accepted")
    print("\n".join("FAIL: " + f for f in fails) or f"PASS: {len(BAD)} rules and the template check all fire")
    return 1 if fails else 0


def main() -> int:
    ap = argparse.ArgumentParser(); ap.add_argument("csv", nargs="?"); ap.add_argument("--show", type=int, default=3)
    ap.add_argument("--self-test", action="store_true")
    a = ap.parse_args()
    if a.self_test: return self_test()
    if not a.csv: ap.error("give a CSV file or --self-test")
    with open(a.csv, encoding="utf-8-sig", newline="") as f: rows = list(csv.DictReader(f))
    if not rows: print("FAIL: no rows read"); return 1
    missing = {"wine_id", "name", "producer", "type", "grape", "country", "region", "appellation"} - set(rows[0])
    if missing: print("FAIL: missing columns", sorted(missing)); return 1
    found, bad = collections.defaultdict(list), set()
    for r in rows:
        for rule, d in problems(r): found[rule].append((r["wine_id"], d)); bad.add(r["wine_id"])
    for rule, hits in sorted(found.items(), key=lambda kv: -len(kv[1])):
        print(f"{rule}: {len(hits)}")
        for h in hits[:a.show]: print("   ", *h)
    print(f"{'FAIL' if bad else 'PASS'}: {len(bad)} of {len(rows)} rows break a rule")
    return 1 if bad else 0


if __name__ == "__main__": sys.exit(main())
