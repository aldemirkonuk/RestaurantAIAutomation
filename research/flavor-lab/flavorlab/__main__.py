"""Lab entry point: `python -m flavorlab <command>` from research/flavor-lab/.

Commands
  adapt-wine-corpus   menu-corpus wines -> flavor vectors (+ dataset cards)
  check-registry      fail if any dataset card is unsound
  fetch <source>      download a pinned external source into data/raw/ (sha256-checked)
  exp-uci-quality     EXP-0002: wine quality from chemistry on real data (results/phase1/)
  exp-fwp-shortcut    EXP-0003: can SommBench FWP measure pairing at all? (results/phase1/)
  m0-wfc              WFC derived labels + cards, frozen producer split + C-menu mask, dev validation report
  m0-baselines        dev-only baseline ladder (L0/L0t/L1) per field and input condition
  prereg-new <id>     write a pre-registration skeleton to docs/prereg/<id>.md
  gate-golden         run the TS basket gate under Node on fixed fixtures -> tests/fixtures/ (parity)
  m1b                 EXP-M1b: the live basket gate on 1,000 taste-blind re-deals of SIM-1 (instrument test I-1)
  build-site          research page -> site/build/index.html
"""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
from collections import Counter
from pathlib import Path

from .adapters.wine_library import WINE_ADAPTER_VERSION, is_wine, to_flavor_vector
from .lexicon import PROPOSED_FAMILIES
from .provenance import LAB_ROOT, DatasetCard, check_registry, sha256_of, upsert
from .sources import SOURCES, fetch
from .space import AROMA_FAMILIES, SCALAR_DIMS, SCHEMA_VERSION

REPO_ROOT = LAB_ROOT.parent.parent
CORPUS = REPO_ROOT / "datasets" / "menu_corpus" / "enriched" / "enriched.json"


def _git_head() -> str:
    try:
        return subprocess.check_output(["git", "-C", str(REPO_ROOT), "rev-parse", "--short", "HEAD"], text=True).strip()
    except Exception:
        return "unknown"


def adapt_wine_corpus(out_dir: Path) -> dict:
    records = json.loads(CORPUS.read_text())
    upsert(DatasetCard(
        dataset_id="menu_corpus_enriched",
        title="Menu-corpus wine lines with LLM-guessed structure and aromas",
        origin="synthetic",
        generator="llm",
        source=f"{CORPUS.relative_to(REPO_ROOT)} (scripts/enrich_wines.py, claude-haiku-4-5; 144 rows in-session)",
        licence="internal; menu lines are from 26 published restaurant menus",
        licence_class="internal",
        version=f"git:{_git_head()}",
        n_records=len(records),
        sha256=sha256_of(CORPUS),
        notes="Identity fields are real menu observations (LLM-extracted); every sensory field is an LLM guess "
              "from the menu line alone. Map: docs/WINE_MODULE_MAP.md.",
    ))

    out_dir.mkdir(parents=True, exist_ok=True)
    out = out_dir / f"wine_vectors_menu_corpus.v{WINE_ADAPTER_VERSION}.jsonl"
    stats: dict = {"records": len(records), "wine": 0, "not_wine": 0, "not_enriched": 0}
    nonnull = Counter()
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
            v = to_flavor_vector(rec, item_id=f"menu_corpus:{i}", dataset_id="wine_vectors_menu_corpus")
            stats["wine"] += 1
            knowledge[v.provenance["knowledge"]] += 1
            for d in SCALAR_DIMS:
                if v.values[d] is not None:
                    nonnull[d] += 1
            for f in AROMA_FAMILIES:
                contract_mass[f] += v.aromas[f]
            for f, w in v.extras.get("aroma_proposed", {}).items():
                proposed_mass[f] += w
            unmatched.update(v.extras.get("aroma_unmatched", []))
            fh.write(json.dumps(v.to_record(), ensure_ascii=False) + "\n")

    upsert(DatasetCard(
        dataset_id="wine_vectors_menu_corpus",
        title="Flavor-space vectors for menu-corpus wines",
        origin="synthetic",
        generator="llm",
        source=f"python -m flavorlab adapt-wine-corpus (adapter {WINE_ADAPTER_VERSION}, schema {SCHEMA_VERSION})",
        licence="internal",
        licence_class="internal",
        version=f"adapter-{WINE_ADAPTER_VERSION}+schema-{SCHEMA_VERSION}+git:{_git_head()}",
        n_records=stats["wine"],
        sha256=sha256_of(out),
        parents=["menu_corpus_enriched"],
        notes="Weak labels only: never use as ground truth for evaluation.",
    ))
    stats["knowledge"] = dict(knowledge)
    stats["non_null_by_dim"] = {d: nonnull[d] for d in SCALAR_DIMS}
    stats["aroma_mass_contract"] = {f: round(contract_mass[f], 1) for f in AROMA_FAMILIES}
    stats["aroma_mass_proposed"] = {f: round(proposed_mass[f], 1) for f in PROPOSED_FAMILIES}
    stats["aroma_unmatched_top"] = unmatched.most_common(25)
    stats["output"] = str(out.relative_to(LAB_ROOT))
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
    pr = sub.add_parser("prereg-new")
    pr.add_argument("prereg_id")
    pr.add_argument("--title", required=True)
    sub.add_parser("gate-golden")
    mb = sub.add_parser("m1b")
    mb.add_argument("--runs", type=int, default=1000)
    sub.add_parser("build-site")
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
    if args.cmd == "build-site":
        from .site import build
        print(build(CORPUS).relative_to(LAB_ROOT))
        return 0
    if args.cmd == "check-registry":
        problems = check_registry()
        for x in problems:
            print("REGISTRY:", x)
        return 1 if problems else 0
    return 2


if __name__ == "__main__":
    sys.exit(main())
