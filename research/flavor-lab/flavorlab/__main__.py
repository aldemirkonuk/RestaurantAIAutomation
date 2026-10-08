"""Lab entry point: `python -m flavorlab <command>` from research/flavor-lab/.

Commands
  adapt-wine-corpus   menu-corpus wines -> flavor vectors (+ dataset cards)
  check-registry      fail if any dataset card is unsound
  fetch <source>      download a pinned external source into data/raw/ (sha256-checked)
  exp-uci-quality     EXP-0002: wine quality from chemistry on real data (results/phase1/)
  exp-fwp-shortcut    EXP-0003: can SommBench FWP measure pairing at all? (results/phase1/)
  m0-wfc              WFC derived labels + cards, frozen producer split + C-menu mask, dev validation report
  m0-baselines        dev-only baseline ladder (L0/L0t/L1) per field and input condition
  s1-dev              EXP-S1 on dev only: alphas, out-of-fold Spearman, power by simulation (results/s1/)
  prereg-new <id>     write a pre-registration skeleton to docs/prereg/<id>.md
  gate-golden         run the TS basket gate under Node on fixed fixtures -> tests/fixtures/ (parity)
  m1b                 EXP-M1b: the live basket gate on 1,000 taste-blind re-deals of SIM-1 (instrument test I-1)
  era5-cds            ERA5 hourly point series from the Copernicus CDS: --plan (default, no network) or
                      --fetch --approved-mb N (into data/raw/era5_cds/: the size estimate must be within N MB
                      before the request, and the payload within N MB before it is cached; nothing caps the
                      bytes in transit). P0-1's pre-registered cell: --lat 44.83 --lon -0.69
  build-site          research page -> site/build/index.html
  rerun [--only ID]   re-run the reproduction list in a scratch copy and compare with HEAD (exit 0/1/2;
                      --fast skips EXP-M1b)
  decide <prereg> <predictions.csv> [--record R] [--write]
                      run the pre-registration's decision rule; --record re-checks a stored decision,
                      --write stores it at results/decisions/<prereg_id>.json
"""

from __future__ import annotations

import argparse
import json
import math
import subprocess
import sys
from collections import Counter
from datetime import date
from pathlib import Path

from .adapters.wine_library import WINE_ADAPTER_VERSION, is_wine, to_flavor_vector
from .lexicon import PROPOSED_FAMILIES
from .provenance import LAB_ROOT, REGISTRY_PATH, DatasetCard, check_registry, sha256_of, upsert
from .sources import SOURCES, fetch
from .space import AROMA_FAMILIES, SCALAR_DIMS, SCHEMA_VERSION

REPO_ROOT = LAB_ROOT.parent.parent
CORPUS = REPO_ROOT / "datasets" / "menu_corpus" / "enriched" / "enriched.json"


def _git_head(repo: Path = REPO_ROOT, lab: Path = LAB_ROOT) -> str:
    """Short HEAD, with +dirty when the lab tree holds uncommitted changes (the build is not that commit).

    Porcelain lists untracked files (`??`); `git describe --dirty` would not see them.
    """
    try:
        head = subprocess.check_output(["git", "-C", str(repo), "rev-parse", "--short", "HEAD"], text=True).strip()
        dirty = subprocess.check_output(["git", "-C", str(repo), "status", "--porcelain", "--", str(lab)],
                                        text=True).strip()
        return head + ("+dirty" if dirty else "")
    except Exception:
        return "unknown"


# The vector card's id carries the adapter version, so a shape change never
# overwrites the card an earlier experiment cites (EXP-0001 cites the 1.0.0 one).
VECTOR_CARD = f"wine_vectors_menu_corpus.v{WINE_ADAPTER_VERSION}"
VECTOR_ORIGIN = ("synthetic", "llm")


def check_vector_matches_card(v, origin: str, generator: str) -> None:
    """One vector has one origin: its card's (ABSENT-DIMS-RECHECK §3.6 item 7)."""
    got = (v.provenance["origin"], v.provenance["generator"])
    if got != (origin, generator):
        raise ValueError(f"{v.item_id}: vector is {got[0]}/{got[1]} but its card {VECTOR_CARD} is {origin}/{generator}")


def adapt_wine_corpus(out_dir: Path, corpus: Path = CORPUS, registry: Path = REGISTRY_PATH) -> dict:
    records = json.loads(corpus.read_text())
    try:
        corpus_source = corpus.relative_to(REPO_ROOT)
    except ValueError:
        corpus_source = corpus
    upsert(DatasetCard(
        dataset_id="menu_corpus_enriched",
        title="Menu-corpus wine lines with LLM-guessed structure and aromas",
        origin="synthetic",
        generator="llm",
        source=f"{corpus_source} (scripts/enrich_wines.py, claude-haiku-4-5; 144 rows in-session)",
        licence="internal; menu lines are from 26 published restaurant menus",
        licence_class="internal",
        version=f"git:{_git_head()}",
        n_records=len(records),
        sha256=sha256_of(corpus),
        notes="Identity fields are real menu observations (LLM-extracted); every sensory field is an LLM guess "
              "from the menu line alone. Map: docs/WINE_MODULE_MAP.md.",
    ), registry)

    out_dir.mkdir(parents=True, exist_ok=True)
    out = out_dir / f"wine_vectors_menu_corpus.v{WINE_ADAPTER_VERSION}.jsonl"
    stats: dict = {"records": len(records), "wine": 0, "not_wine": 0, "not_enriched": 0}
    by_basis: dict[str, Counter] = {d: Counter() for d in SCALAR_DIMS}
    knowledge = Counter()
    unmatched = Counter()
    proposed_mass = Counter()
    contract_mass = Counter()
    with open(out, "w") as fh:
        for i, rec in enumerate(records):
            if not rec.get("enrichment"):
                stats["not_enriched"] += 1
                continue
            if not is_wine(rec):
                stats["not_wine"] += 1
                continue
            v = to_flavor_vector(rec, item_id=f"menu_corpus:{i}", dataset_id=VECTOR_CARD)
            check_vector_matches_card(v, *VECTOR_ORIGIN)
            stats["wine"] += 1
            knowledge[v.provenance["knowledge"]] += 1
            for d in SCALAR_DIMS:
                by_basis[d][v.basis[d]] += 1
            for f in AROMA_FAMILIES:
                contract_mass[f] += v.aromas[f]
            for f, w in v.extras.get("aroma_proposed", {}).items():
                proposed_mass[f] += w
            unmatched.update(v.extras.get("aroma_unmatched", []))
            fh.write(json.dumps(v.to_record(), ensure_ascii=False) + "\n")

    upsert(DatasetCard(
        dataset_id=VECTOR_CARD,
        title="Flavor-space vectors for menu-corpus wines",
        origin=VECTOR_ORIGIN[0],
        generator=VECTOR_ORIGIN[1],
        source=f"python -m flavorlab adapt-wine-corpus (adapter {WINE_ADAPTER_VERSION}, schema {SCHEMA_VERSION})",
        licence="internal",
        licence_class="internal",
        version=f"adapter-{WINE_ADAPTER_VERSION}+schema-{SCHEMA_VERSION}+git:{_git_head()}",
        n_records=stats["wine"],
        sha256=sha256_of(out),
        parents=["menu_corpus_enriched"],
        notes="Weak labels only: never use as ground truth for evaluation. Each cell's basis says why it holds "
              "what it holds (PROP-003); unknown cells are None, never 0.0.",
    ), registry)
    stats["knowledge"] = dict(knowledge)
    # Counted by (dim, basis), never as one pooled non-null count: a valued cell and an
    # asserted zero are both non-null, and an unknown reason is information.
    stats["basis_by_dim"] = {d: dict(sorted(by_basis[d].items())) for d in SCALAR_DIMS}
    stats["aroma_mass_contract"] = {f: round(contract_mass[f], 1) for f in AROMA_FAMILIES}
    stats["aroma_mass_proposed"] = {f: round(proposed_mass[f], 1) for f in PROPOSED_FAMILIES}
    stats["aroma_unmatched_top"] = unmatched.most_common(25)
    try:
        stats["output"] = str(out.relative_to(LAB_ROOT))
    except ValueError:
        stats["output"] = str(out)
    (out_dir / f"wine_vectors_menu_corpus.v{WINE_ADAPTER_VERSION}.report.json").write_text(json.dumps(stats, indent=2))
    return stats


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(prog="flavorlab")
    sub = p.add_subparsers(dest="cmd", required=True)
    a = sub.add_parser("adapt-wine-corpus")
    a.add_argument("--out", type=Path, default=LAB_ROOT / "data" / "processed")
    sub.add_parser("check-registry")
    f = sub.add_parser("fetch")
    f.add_argument("source", choices=sorted(SOURCES))
    sub.add_parser("exp-uci-quality")
    sub.add_parser("exp-fwp-shortcut")
    sub.add_parser("m0-wfc")
    sub.add_parser("m0-baselines")
    sub.add_parser("m0-alko")
    sub.add_parser("s1-dev")
    pr = sub.add_parser("prereg-new")
    pr.add_argument("prereg_id")
    pr.add_argument("--title", required=True)
    sub.add_parser("gate-golden")
    mb = sub.add_parser("m1b")
    mb.add_argument("--runs", type=int, default=1000)
    e5 = sub.add_parser("era5-cds")
    e5.add_argument("--lat", type=float, required=True)
    e5.add_argument("--lon", type=float, required=True)
    e5.add_argument("--start", type=date.fromisoformat, required=True)
    e5.add_argument("--end", type=date.fromisoformat, required=True)
    e5.add_argument("--var", action="append", help="t2m, d2m or tp; repeatable (default t2m + tp)")
    mode = e5.add_mutually_exclusive_group()
    mode.add_argument("--plan", action="store_true", help="print the request and size; no network (default)")
    mode.add_argument("--fetch", action="store_true",
                      help="download when the size estimate is within --approved-mb; a larger payload is not cached")
    e5.add_argument("--approved-mb", type=float, help="the founder's approved size in MB: positive and finite")
    sub.add_parser("build-site")
    rr = sub.add_parser("rerun")
    rr.add_argument("--only", action="append", default=[])
    rr.add_argument("--fast", action="store_true")
    dc = sub.add_parser("decide")
    dc.add_argument("prereg", type=Path)
    dc.add_argument("predictions", type=Path)
    dc.add_argument("--record", type=Path)
    dc.add_argument("--write", action="store_true")
    args = p.parse_args(argv)
    if args.cmd == "adapt-wine-corpus":
        print(json.dumps(adapt_wine_corpus(args.out), indent=2))
        return 0
    if args.cmd == "fetch":
        for path in fetch(args.source):
            print(path.relative_to(LAB_ROOT))
        return 0
    if args.cmd == "exp-uci-quality":
        from .experiments import uci_quality
        uci_quality.main()
        print("results/phase1/uci_quality.v%s.json" % uci_quality.EXPERIMENT_VERSION)
        return 0
    if args.cmd == "exp-fwp-shortcut":
        from .experiments import fwp_shortcut
        fwp_shortcut.main()
        print("results/phase1/fwp_shortcut.v%s.json" % fwp_shortcut.EXPERIMENT_VERSION)
        return 0
    if args.cmd == "m0-wfc":
        from . import m0
        print(json.dumps(m0.run(), indent=2))
        return 0
    if args.cmd == "m0-baselines":
        from . import m0
        print(json.dumps(m0.baselines(), indent=2))
        return 0
    if args.cmd == "m0-alko":
        from . import alko_pricelist
        print(json.dumps(alko_pricelist.run(), indent=2))
        return 0
    if args.cmd == "s1-dev":
        from . import s1
        print(json.dumps(s1.dev(), indent=2))
        return 0
    if args.cmd == "prereg-new":
        from .testlog import new_prereg
        print(new_prereg(args.prereg_id, args.title).relative_to(LAB_ROOT))
        return 0
    if args.cmd == "gate-golden":
        from .gate_golden import build as golden
        print(json.dumps(golden(), indent=2))
        return 0
    if args.cmd == "m1b":
        from . import m1b
        print(json.dumps(m1b.run(args.runs), indent=2))
        return 0
    if args.cmd == "era5-cds":
        from . import weather_cds as wc
        names = args.var or ["t2m", "tp"]
        if any(n not in wc.SHORT for n in names):
            p.error(f"--var takes {sorted(wc.SHORT)}, got {names}")
        req = wc.PointRequest(args.lat, args.lon, args.start, args.end, tuple(wc.SHORT[n] for n in names))
        if not args.fetch:
            print(json.dumps(wc.plan(req), indent=2))
            return 0
        if args.approved_mb is None:
            p.error("--fetch needs --approved-mb N (the founder's approved size, in MB)")
        if not (math.isfinite(args.approved_mb) and args.approved_mb > 0):
            p.error(f"--approved-mb {args.approved_mb}: need a positive, finite number of MB")
        path = wc.fetch(req, approved_bytes=args.approved_mb * 1e6)
        print(path.relative_to(LAB_ROOT))
        return 0
    if args.cmd == "build-site":
        from .site import build
        print(build(CORPUS).relative_to(LAB_ROOT))
        return 0
    if args.cmd == "rerun":
        from .rerun import rerun
        code, report = rerun(tuple(args.only), include_slow=not args.fast)
        print("\n".join(report))
        return code
    if args.cmd == "decide":
        from .decide import decide_files, verify_record
        if args.record:
            problems = verify_record(args.record, args.prereg, args.predictions)
            print("\n".join(problems) or "decision record matches the rule")
            return 1 if problems else 0
        out = decide_files(args.prereg, args.predictions)
        if args.write:
            dest = LAB_ROOT / "results" / "decisions" / f"{out['prereg_id']}.json"
            if dest.exists():
                p.error(f"{dest.relative_to(LAB_ROOT)} exists; a decision is never rewritten")
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_text(json.dumps(out, indent=2) + "\n")
        print(json.dumps(out, indent=2))
        return 0
    if args.cmd == "check-registry":
        problems = check_registry()
        for x in problems:
            print("REGISTRY:", x)
        return 1 if problems else 0
    return 2


if __name__ == "__main__":
    sys.exit(main())
