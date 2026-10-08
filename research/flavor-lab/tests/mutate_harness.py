"""Mutation check for tests/test_harness.py: every mutation must turn the suite RED.

Run from the lab root: `python3.11 tests/mutate_harness.py`. Each mutated module is copied aside
first and restored byte-identical at the end (checked), whatever the run does.
"""
import filecmp, os, shutil, subprocess, sys, tempfile
from pathlib import Path

LAB = Path(__file__).resolve().parents[1]
F = LAB / "flavorlab"
M = [
    ("attest", "dirty never refused", 'if not state["commit"] or state["dirty"]:', 'if not state["commit"]:'),
    ("attest", "no commit allowed", 'if not state["commit"] or state["dirty"]:', 'if state["dirty"]:'),
    ("attest", "unpinned allowed", "        if unpinned:\n", "        if False:\n"),
    ("attest", "git failure reads clean", 'return {"commit": None, "dirty": True}', 'return {"commit": None, "dirty": False}'),
    ("attest", "untracked not dirty", '"status", "--porcelain", "--"', '"status", "--porcelain", "--untracked-files=no", "--"'),
    ("attest", "lineage not closed", "stack.extend(cards[cid].parents if cid in cards else [])", "pass"),
    ("attest", "source pin ignored", "elif cid in SOURCES:", "elif False:"),
    ("attest", "dirty not marked", 'commit + ("+dirty" if state["dirty"] else "")', "commit"),
    ("evaluation", "attestation not recorded", '"instrument_test": instrument_test, **attestation}', '"instrument_test": instrument_test}'),
    ("prereg", "no block allowed", 'raise PreregBlockError("no ```prereg block")', "return {}"),
    ("prereg", "two blocks allowed", "if len(found) > 1:", "if False:"),
    ("prereg", "placeholder allowed", "if PLACEHOLDER.search(found[0]):", "if False:"),
    ("prereg", "sha not matched", 'if block["split_sha256"] != split_sha256:', "if False:"),
    ("prereg", "target not matched", 'if target is not None and block["target"] != target:', "if False:"),
    ("prereg", "baseline may contend", 'elif block["baseline"] in contenders:', "elif False:"),
    ("prereg", "few draws allowed", 'if d["n_boot"] < MIN_BOOT:', "if False:"),
    ("prereg", "extra keys allowed", "    if extra:\n", "    if False:\n"),
    ("prereg", "negative margin", 'if d["margin"] < 0:', "if False:"),
    ("testlog", "block not checked", "    problems += block_problems(text, split_sha256=split_sha256, target=target, split_id=split_id)\n", ""),
    ("decide", "holm is bonferroni-free", "stopped = stopped or pvalues[k] > alpha / (m - i)", "stopped = stopped or pvalues[k] > alpha"),
    ("decide", "holm never stops", "stopped = stopped or pvalues[k] > alpha / (m - i)", "stopped = pvalues[k] > alpha / (m - i)"),
    ("decide", "unpaired draws", "base = metric(y[ix], preds[block[\"baseline\"]][ix])", "base = metric(y, preds[block[\"baseline\"]])"),
    ("decide", "p ignores margin", "sum(s <= d[\"margin\"] for s in skills[k])", "sum(s < -1e9 for s in skills[k])"),
    ("decide", "undeclared allowed", "    if columns - set(declared):\n", "    if False:\n"),
    ("decide", "nan dropped", '.isna().any().any():', '.isna().all().all():'),
    ("decide", "claim not compared", 'if claim.get("verdict") != decision["verdict"]:', "if False:"),
    ("decide", "bytes not compared", 'if record.get(f"{name}_sha256") != _sha(path):', "if False:"),
    ("evaluation", "attestation after open", "    attestation = attest([label_card, *feature_cards], cards, partition=partition, seed=seed,\n                         instrument_test=instrument_test, code=code, files=input_files)\n" + "    value = metric(y_true, y_pred)  # before the open: a raise here leaves the test unopened\n" + "    opened = None\n    if scored_test:\n        opened = open_test(target, split_id, split_sha256, prereg, adaptive=adaptive, log_path=log_path, **open_kw)\n",
     "    value = metric(y_true, y_pred)  # before the open: a raise here leaves the test unopened\n" + "    opened = None\n    if scored_test:\n        opened = open_test(target, split_id, split_sha256, prereg, adaptive=adaptive, log_path=log_path, **open_kw)\n" + "    attestation = attest([label_card, *feature_cards], cards, partition=partition, seed=seed,\n                         instrument_test=instrument_test, code=code, files=input_files)\n"),
    ("evaluation", "scored after open", "    value = metric(y_true, y_pred)  # before the open: a raise here leaves the test unopened\n" + "    opened = None\n    if scored_test:\n        opened = open_test(target, split_id, split_sha256, prereg, adaptive=adaptive, log_path=log_path, **open_kw)\n", "    opened = None\n    if scored_test:\n        opened = open_test(target, split_id, split_sha256, prereg, adaptive=adaptive, log_path=log_path, **open_kw)\n" + "    value = metric(y_true, y_pred)  # before the open: a raise here leaves the test unopened\n"),
    ("attest", "input files ignored", "    for f in files:\n", "    for f in ():\n"),
    ("attest", "missing file pinned", 'if f.is_file() else None', 'if f.is_file() else {"sha256": None, "basis": "file"}'),
    ("decide", "numbers not compared", "if got is not None and got != row[field]:", "if False:"),
    ("decide", "baseline not compared", 'if base is not None and base != decision["baseline"]["point"]:', "if False:"),
    ("s1", "block not matched", "    if problems:\n        raise S1RunError", "    if False:\n        raise S1RunError"),
    ("s1", "contenders unchecked", "    if unknown:\n", "    if False:\n"),
    ("s1", "test output rewritten", "for q in (predictions_out, record_path) if q.exists()]", "for q in () if q.exists()]"),
    ("s1", "csv written before attestation", "        staged = Path(tmp) / predictions_out.name\n", "        staged = predictions_out\n"),
    ("s1", "record not stored", '    record_path.write_text(json.dumps(record, indent=2) + "\\n")\n', ""),
    ("rerun", "numbers not compared", "if k not in a or k not in b or not _same(a[k], b[k], check.tol)", "if k not in a or k not in b"),
    ("rerun", "empty check passes", "    if not a:\n", "    if False:\n"),
    ("rerun", "ignore ignored", "        if str(k) in ignore:\n", "        if False:\n"),
    ("rerun", "ambiguous pick", "if len(hits) != 1:", "if not hits:"),
]
TESTS = ["tests/test_harness.py", "tests/test_m0_contract.py", "tests/test_s1.py"]
tmp = Path(tempfile.mkdtemp(prefix="flavorlab-mut-"))
mods = sorted({m for m, *_ in M})
for m in mods:
    shutil.copy2(F / f"{m}.py", tmp / f"{m}.py")
res = []
try:
    for mod, name, a, b in M:
        src = (tmp / f"{mod}.py").read_text()
        assert src.count(a) == 1, f"{name}: the target text is gone or repeated"
        (F / f"{mod}.py").write_text(src.replace(a, b))
        r = subprocess.run([sys.executable, "-m", "pytest", "-q", "-x", "-p", "no:cacheprovider", *TESTS], cwd=LAB,
                           capture_output=True, text=True, env={**os.environ, "OMP_NUM_THREADS": "1"})
        shutil.copy2(tmp / f"{mod}.py", F / f"{mod}.py")
        res.append((f"{mod}: {name}", "RED" if r.returncode else "survived"))
finally:
    for m in mods:
        shutil.copy2(tmp / f"{m}.py", F / f"{m}.py")
print("\n".join(f"{n}: {v}" for n, v in res))
print("restored identical:", all(filecmp.cmp(tmp / f"{m}.py", F / f"{m}.py", shallow=False) for m in mods))
print("survivors:", sum(v != "RED" for _, v in res))  # must be 0
