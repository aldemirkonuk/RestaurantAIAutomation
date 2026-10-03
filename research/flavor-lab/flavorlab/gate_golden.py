"""Golden outputs from the TypeScript gate itself, for the parity test.

`python -m flavorlab gate-golden` copies association.ts and statistics.ts to a
temp dir, runs them under Node's type stripping (Node >= 22.6) on fixed fixtures,
and writes tests/fixtures/basket_gate_golden.json with the sha256 of both files.
The parity test fails when either file changes, until this is re-run.
"""

from __future__ import annotations

import json
import subprocess
import tempfile
from pathlib import Path

from . import sim1
from .basket_gate import REPO, TS_SOURCES, transactions_from_checks
from .provenance import LAB_ROOT, sha256_of

GOLDEN = LAB_ROOT / "tests" / "fixtures" / "basket_gate_golden.json"
TOP = 50

DRIVER = """
import { readFileSync } from "node:fs";
import { pairAssociations } from "./association.ts";
const fx = JSON.parse(readFileSync(process.argv[2], "utf8"));
const out = fx.map((f) => {
  const pairs = pairAssociations(f.transactions, f.opts);
  // insight-generator.service.ts, "Basket affinity." block
  let gate = null;
  if (f.transactions.length >= 10) {
    const top = pairAssociations(f.transactions, { minCount: 3, maxPairs: 3 });
    gate = top.find((p) => p.lift > 1.3 && p.pValue < 0.1) ?? null;
  }
  return { name: f.name, n_pairs: pairs.length, sum_lift: pairs.reduce((s, p) => s + p.lift, 0),
           pairs: pairs.slice(0, %d), gate };
});
process.stdout.write(JSON.stringify(out));
""" % TOP


def fixtures() -> list[dict]:
    toy = [["ribeye", "malbec"]] * 4 + [["malbec"], ["ribeye"], ["salmon", "chablis"], ["salmon", "chablis"]]
    # UTF-16 vs code-point order (emoji vs fullwidth), case, Turkish letters, repeats, lift ties
    uni = ([["😀 tatlı", "ｚeytin", "Çay"]] * 3 + [["çay", "Ayran", "ayran", "Ayran"]] * 4 +
           [["Ayran", "Çay"]] * 3 + [["ｚeytin", "ayran"]] * 3 + [["Rakı Tek", "Beyaz Peynir", "Kavun"]] * 5 +
           [["Kavun", "Rakı Tek"]] * 2 + [["Beyaz Peynir"], ["Su", "Ekmek"]] * 3)
    # Two pairs tie on lift; JS keeps Map insertion order, so the pair seen first wins although it sorts later.
    tie = [["C", "D"]] * 3 + [["A", "B"]] * 3 + [["E", "F"]] * 14
    inp = sim1.regenerate()
    realised = transactions_from_checks(sim1.deal(inp, sim1.SEED_REALISED))
    redeal = transactions_from_checks(sim1.deal(inp, sim1.redeal_prefix(20261002, 7)))
    return [
        {"name": "spec-toy", "transactions": toy, "opts": {"minCount": 2}},
        {"name": "spec-prune", "transactions": [["a", "b"], ["c", "d"]], "opts": {"minCount": 2}},
        {"name": "unicode-ties", "transactions": uni, "opts": {"minCount": 3}},
        {"name": "min-support-max-pairs", "transactions": uni, "opts": {"minCount": 1, "minSupport": 0.1, "maxPairs": 4}},
        {"name": "tie-order", "transactions": tie, "opts": {"minCount": 3}},
        {"name": "tuzlu-realised-first-400", "transactions": realised[:400], "opts": {"minCount": 3}},
        {"name": "tuzlu-realised-all", "transactions": realised, "opts": {"minCount": 3}},
        {"name": "tuzlu-redeal-7-all", "transactions": redeal, "opts": {"minCount": 3}},
    ]


def build() -> dict:
    fx = fixtures()
    with tempfile.TemporaryDirectory() as tmp:
        d = Path(tmp)
        for k in ("association", "statistics"):
            src = (REPO / TS_SOURCES[k]).read_text()
            (d / f"{k}.ts").write_text(src.replace('from "./statistics"', 'from "./statistics.ts"'))
        (d / "driver.mjs").write_text(DRIVER)
        (d / "fx.json").write_text(json.dumps(fx, ensure_ascii=False))
        res = subprocess.run(["node", "--experimental-strip-types", "--no-warnings", "driver.mjs", "fx.json"],
                             cwd=d, check=True, capture_output=True, text=True)
        node = subprocess.run(["node", "--version"], capture_output=True, text=True).stdout.strip()
    body = {"node": node, "top": TOP,
            "sha256": {k: sha256_of(REPO / TS_SOURCES[k]) for k in ("association", "statistics")},
            "fixtures": [{**f, "out": o} for f, o in zip(fx, json.loads(res.stdout))]}
    for f in body["fixtures"]:
        if f["name"].startswith("tuzlu-"):
            f["transactions"] = None  # rebuilt from data/sim by the test, to keep the fixture small
    GOLDEN.parent.mkdir(parents=True, exist_ok=True)
    GOLDEN.write_text(json.dumps(body, ensure_ascii=False, separators=(",", ":")) + "\n")
    return {"path": str(GOLDEN.relative_to(LAB_ROOT)), "node": node, "fixtures": len(fx)}
