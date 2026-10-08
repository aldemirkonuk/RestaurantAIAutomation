"""The re-run harness (harness Phase B, ADR 0263 ruling 30): does each committed number come back?

`REPRO` is the lab's reproduction list, one entry per experiment: the command that made its
result files and the values to compare. `rerun()` copies the lab into a scratch directory
(so the real results, registry and splits are never touched), runs each command there, and
compares the new values with the ones committed at HEAD:
- a check with a `path` compares that one value (strings exactly, numbers within `tol`);
- a check without one compares every numeric leaf of the file, minus `ignore`d keys.

Exit codes follow scripts/check_decision_claims.sh: 0 all match, 1 a mismatch, 2 a check
that cannot run (missing input, file not committed, command failed). Cannot-run is a failure.
The site prints `repro_text()`, so the page and this list cannot drift apart.
"""

from __future__ import annotations

import json
import math
import os
import shutil
import subprocess
import sys
import tempfile
from dataclasses import dataclass, field
from pathlib import Path

from .provenance import LAB_ROOT

REPO_ROOT = LAB_ROOT.parent.parent
LAB_REL = LAB_ROOT.relative_to(REPO_ROOT)


@dataclass(frozen=True)
class Check:
    file: str  # relative to the lab root
    path: str = ""  # "/a/b/0"; a list segment "key=value" picks the element whose key equals value
    tol: float = 1e-9  # relative, for numbers
    ignore: tuple[str, ...] = ()  # leaf keys skipped in a whole-file compare


@dataclass(frozen=True)
class Repro:
    rid: str
    argv: tuple[str, ...]
    checks: tuple[Check, ...]
    needs: tuple[str, ...] = ()  # inputs, relative to the repo root
    env: dict = field(default_factory=dict)
    slow: bool = False


def _card(cid: str, key: str) -> Check:
    return Check("data/REGISTRY.json", f"/datasets/dataset_id={cid}/{key}")


REPRO: tuple[Repro, ...] = (
    Repro("EXP-0001", ("adapt-wine-corpus",),
          (_card("wine_vectors_menu_corpus.v2.0.0", "sha256"), _card("wine_vectors_menu_corpus.v2.0.0", "n_records")),
          needs=("datasets/menu_corpus/enriched/enriched.json",)),
    Repro("EXP-0002", ("exp-uci-quality",), (Check("results/phase1/uci_quality.v1.0.0.json"),),
          needs=(f"{LAB_REL}/data/raw/uci_wine_quality",)),
    Repro("EXP-0003", ("exp-fwp-shortcut",), (Check("results/phase1/fwp_shortcut.v1.0.0.json"),),
          needs=(f"{LAB_REL}/data/raw/sommbench_fwp",)),
    Repro("M0", ("m0-wfc",),
          (Check("splits/wfc_producer_v1.json", "/sha256"), Check("splits/wfc_cmenu_mask_v1.json", "/sha256"),
           Check("results/m0/wfc_label_validation.v1.json"), Check("results/m0/wfc_label_validation.v2.json"),
           Check("results/m0/menu_fillrates.v1.json"), _card("wfc_eu_term_still_v2", "sha256"),
           _card("wfc_eu_band_still_v1", "sha256"), _card("wfc_eu_dosage_sparkling_v1", "sha256")),
          needs=(f"{LAB_REL}/data/raw/sommbench_wfc", "datasets/menu_corpus/extracted")),
    Repro("M0-baselines", ("m0-baselines",), (Check("results/m0/baselines_dev.v2.json"),),
          needs=(f"{LAB_REL}/data/raw/sommbench_wfc", "datasets/menu_corpus/extracted")),
    Repro("EXP-0005", ("m0-alko",),
          (Check("results/m0/alko_acidity_check.v1.json"), Check("results/m0/baselines_dev_alko_with.v1.json")),
          needs=(f"{LAB_REL}/data/raw/alko_pricelist_wayback", f"{LAB_REL}/data/raw/sommbench_wfc")),
    Repro("EXP-M1b", ("m1b", "--runs", "1000"), (Check("results/m1b/basket_gate_null.v1.json"),),
          needs=(f"{LAB_REL}/data/sim",), env={"OMP_NUM_THREADS": "1"}, slow=True),
    Repro("EXP-S1-dev", ("s1-dev",), (Check("results/s1/dev_ladder.v1.json"),),
          needs=(f"{LAB_REL}/data/raw/sommbench_wfc",), env={"OMP_NUM_THREADS": "1"}, slow=True),
)


def repro_text() -> str:
    lines = ["cd research/flavor-lab"]
    for r in REPRO:
        env = " ".join(f"{k}={v}" for k, v in r.env.items())
        cmd = " ".join(filter(None, [env, "python -m flavorlab", *r.argv]))
        lines.append(f"{cmd:<56}# {r.rid}")
    lines += ["python -m flavorlab rerun                               # all of the above, compared with HEAD",
              "python -m flavorlab build-site                          # this page", "pytest -q"]
    return "\n".join(lines)


class ResolveError(KeyError):
    pass


def resolve(doc, path: str):
    node = doc
    for seg in filter(None, path.split("/")):
        if isinstance(node, list) and "=" in seg:
            k, v = seg.split("=", 1)
            hits = [x for x in node if isinstance(x, dict) and str(x.get(k)) == v]
            if len(hits) != 1:
                raise ResolveError(f"{path}: {len(hits)} elements with {k}={v}")
            node = hits[0]
        elif isinstance(node, list):
            node = node[int(seg)]
        elif isinstance(node, dict) and seg in node:
            node = node[seg]
        else:
            raise ResolveError(f"{path}: no {seg!r}")
    return node


def numeric_leaves(doc, ignore: tuple[str, ...] = (), prefix: str = "") -> dict[str, float]:
    out: dict[str, float] = {}
    items = doc.items() if isinstance(doc, dict) else enumerate(doc) if isinstance(doc, list) else ()
    for k, v in items:
        if str(k) in ignore:
            continue
        p = f"{prefix}/{k}"
        if isinstance(v, bool) or v is None:
            continue
        if isinstance(v, (int, float)):
            out[p] = float(v)
        else:
            out.update(numeric_leaves(v, ignore, p))
    return out


def _same(a, b, tol: float) -> bool:
    if isinstance(a, (int, float)) and isinstance(b, (int, float)) and not isinstance(a, bool):
        if math.isnan(a) or math.isnan(b):
            return math.isnan(a) and math.isnan(b)
        return math.isclose(a, b, rel_tol=tol, abs_tol=tol)
    return a == b


def compare(check: Check, committed, fresh) -> list[str]:
    if check.path:
        try:
            a, b = resolve(committed, check.path), resolve(fresh, check.path)
        except (ResolveError, IndexError, ValueError) as e:
            return [f"{check.file}{check.path}: {e}"]
        return [] if _same(a, b, check.tol) else [f"{check.file}{check.path}: committed {a!r}, re-run {b!r}"]
    a, b = numeric_leaves(committed, check.ignore), numeric_leaves(fresh, check.ignore)
    out = [f"{check.file}{k}: committed {a.get(k)!r}, re-run {b.get(k)!r}"
           for k in sorted(set(a) | set(b)) if k not in a or k not in b or not _same(a[k], b[k], check.tol)]
    if not a:
        out.append(f"{check.file}: no numeric values to compare (a whole-file check that checks nothing)")
    return out


def committed_json(rel: str, rev: str = "HEAD"):
    """The file as committed at `rev`; None when it is not in that commit."""
    r = subprocess.run(["git", "-C", str(REPO_ROOT), "show", f"{rev}:{LAB_REL}/{rel}"], capture_output=True, text=True)
    return json.loads(r.stdout) if r.returncode == 0 else None


def _scratch_lab(dest: Path) -> Path:
    lab = dest / LAB_REL
    shutil.copytree(LAB_ROOT, lab, symlinks=True,
                    ignore=shutil.ignore_patterns("__pycache__", ".pytest_cache", "build"))
    (dest / "datasets").symlink_to(REPO_ROOT / "datasets", target_is_directory=True)
    return lab


def run_one(r: Repro, lab: Path, rev: str = "HEAD") -> tuple[int, list[str]]:
    missing = [n for n in r.needs if not (REPO_ROOT / n).exists()]
    if missing:
        return 2, [f"{r.rid}: cannot run, missing input {missing}"]
    committed = {c.file: committed_json(c.file, rev) for c in r.checks}
    absent = sorted(f for f, v in committed.items() if v is None)
    if absent:
        return 2, [f"{r.rid}: cannot check, not committed at {rev}: {absent}"]
    env = {**os.environ, "PYTHONPATH": str(lab), "PYTHONDONTWRITEBYTECODE": "1", **r.env}
    proc = subprocess.run([sys.executable, "-m", "flavorlab", *r.argv], cwd=lab, env=env, capture_output=True,
                          text=True)
    if proc.returncode:
        return 2, [f"{r.rid}: command failed ({proc.returncode}): {proc.stderr.strip()[-400:]}"]
    problems = []
    for c in r.checks:
        fresh_path = lab / c.file
        if not fresh_path.exists():
            problems.append(f"{r.rid}: {c.file} was not written")
            continue
        problems += [f"{r.rid}: {p}" for p in compare(c, committed[c.file], json.loads(fresh_path.read_text()))]
    return (1 if problems else 0), problems


def rerun(only: tuple[str, ...] = (), include_slow: bool = True, rev: str = "HEAD") -> tuple[int, list[str]]:
    chosen = [r for r in REPRO if (not only or r.rid in only) and (include_slow or not r.slow or r.rid in only)]
    unknown = sorted(set(only) - {r.rid for r in REPRO})
    if unknown:
        return 2, [f"unknown reproduction ids {unknown}"]
    worst, report = 0, []
    with tempfile.TemporaryDirectory(prefix="flavorlab-rerun-") as tmp:
        lab = _scratch_lab(Path(tmp))
        for r in chosen:
            code, lines = run_one(r, lab, rev)
            worst = max(worst, code)
            report += lines or [f"{r.rid}: match ({len(r.checks)} checks)"]
    return worst, report
