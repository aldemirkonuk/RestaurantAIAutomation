"""Mutation check for tests/test_alko_pricelist.py: every mutation must turn the suite RED.

Run from the lab root: `python3.11 tests/mutate_alko.py`. The module is copied aside first
and restored byte-identical at the end (checked), whatever the run does.
Not mutated, on purpose: the interval's open top edge. Part B's edges are whole g/l and
stated acidity has one decimal, so a closed top changes no stated value (equivalent mutant).
"""
import filecmp, os, shutil, subprocess, sys, tempfile
from pathlib import Path

LAB = Path(__file__).resolve().parents[1]
P = LAB / "flavorlab" / "alko_pricelist.py"
M = [
   ("no sugar check", 'm["override"] = m["f1_with_any"].notna() & m["sugar_consistent"]', 'm["override"] = m["f1_with_any"].notna()'),
   ("driest at the point", "driest = part_b(max(0.0, sugar - sugar_step / 2), top(ta, ta_step))", "driest = part_b(sugar, ta)"),
   ("sweetest at the point", "sweetest = part_b(top(sugar, sugar_step), max(0.0, ta - ta_step / 2))", "sweetest = part_b(sugar, ta)"),
   ("sweetest at high acidity", "sweetest = part_b(top(sugar, sugar_step), max(0.0, ta - ta_step / 2))", "sweetest = part_b(top(sugar, sugar_step), top(ta, ta_step))"),
   ("two classes pick one", "next(iter(c)) if c and len(c) == 1 else None", "min(c) if c else None"),
   ("blank sugar read high", "BLANK_SUGAR = 0.5", "BLANK_SUGAR = 30.0"),
   ("blank states only 0", 'm["sugar_gl"].isin([0, 1])', 'm["sugar_gl"].isin([0])'),
   ("blank states any sugar", '(stated | (blank & m["sugar_gl"].isin([0, 1])))', '(stated | blank)'),
   ("earliest snapshot wins", 'pl.sort_values("snapshot", ascending=False)', 'pl.sort_values("snapshot", ascending=True)'),
   ("dev_only off", "if not dev.all():", "if False:"),
   ("price list read first", "m = join(dev_only(dev_still, manifest), load_snapshots())", "pl = load_snapshots(); m = join(dev_only(dev_still, manifest), pl)"),
   ("dry edge strict", "ta >= sugar - 2", "ta > sugar - 2"),
   ("md edge strict", "if sugar <= 12 or", "if sugar < 12 or"),
   ("ms edge strict", 'return "medium sweet" if sugar <= 45', 'return "medium sweet" if sugar < 45'),
   ("md acid edge", "ta >= sugar - 10", "ta > sugar - 10"),
   ("cells by position", 'cells[_col_index(c.get("r"))] = val', "cells[len(cells)] = val"),
   ("sha unchecked", "if got != sha:", "if False:"),
   ("zeros stripped", "return m.group(1) if m else None", 'return m.group(1).lstrip("0") if m else None'),
   ("no v2 fallback", 'm["f1_with"] = m["f1_with_any"].where(m["override"], m["f1"])', 'm["f1_with"] = m["f1_with_any"]'),
   ("no rounding", '~blank & (m["sugar_gl_pl"].round() == m["sugar_gl"])', '~blank & (m["sugar_gl_pl"] == m["sugar_gl"])'),
   ("num coerces", "errors=\"raise\"", "errors=\"coerce\""),
]
ORIG = Path(tempfile.mkdtemp(prefix="flavorlab-mut-")) / "alko_pricelist.py.orig"
shutil.copy2(P, ORIG)
src = ORIG.read_text()
res = []
try:
    for name, a, b in M:
        assert src.count(a) == 1, f"{name}: the target text is gone or repeated"
        P.write_text(src.replace(a, b))
        r = subprocess.run([sys.executable, "-m", "pytest", "-q", "-x", "tests/test_alko_pricelist.py"], cwd=LAB,
                           capture_output=True, text=True, env={**os.environ, "OMP_NUM_THREADS": "1"})
        res.append((name, "RED" if r.returncode else "survived"))
finally:
    shutil.copy2(ORIG, P)
print("\n".join(f"{n}: {v}" for n, v in res))
print("restored identical:", filecmp.cmp(ORIG, P, shallow=False))
print("survivors:", sum(v != "RED" for _, v in res))  # must be 0; last run 2026-10-03: 21/21 RED
