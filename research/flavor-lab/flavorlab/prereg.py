"""The machine-readable pre-registration block (harness Phase C, ADR 0263 ruling 30).

Closes gap G4 of docs/evidence/routes/harness.md: the prose sections say what will be done,
but nothing could check a reported verdict against them. Each pre-registration now ends
with one fenced block, written as JSON:

    ```prereg
    {"prereg_id": "EXP-S1", "target": "S1", ...}
    ```

`block_problems` is what `testlog.check_prereg` runs; `flavorlab/decide.py` reads the same
block and runs the decision rule itself, so the verdict comes from the block, not the prose.
The prose sections stay; the block does not replace them.
"""

from __future__ import annotations

import json
import re

PLACEHOLDER = re.compile(r"TODO|<fill>", re.I)
BLOCK_RE = re.compile(r"^```prereg[ \t]*\n(.*?)^```[ \t]*$", re.M | re.S)

METRIC_NAMES = ("spearman", "balanced_accuracy")
RULES = ("paired_cluster_bootstrap",)
MULTIPLICITY = ("holm",)
MIN_BOOT = 1000

REQUIRED = {
    "prereg_id": str, "target": str, "split_id": str, "split_sha256": str, "partition": str,
    "label_card": str, "inputs": str, "primary_metric": str, "baseline": str, "contenders": list,
    "decision": dict, "analysis_code": dict,
}
DECISION_REQUIRED = {"rule": str, "n_boot": int, "seed": int, "alpha": float, "multiplicity": str, "margin": float}


class PreregBlockError(ValueError):
    pass


def parse_block(text: str) -> dict:
    found = BLOCK_RE.findall(text)
    if not found:
        raise PreregBlockError("no ```prereg block")
    if len(found) > 1:
        raise PreregBlockError(f"{len(found)} ```prereg blocks; exactly one is allowed")
    if PLACEHOLDER.search(found[0]):
        raise PreregBlockError("the ```prereg block still holds a placeholder")
    try:
        block = json.loads(found[0])
    except json.JSONDecodeError as e:
        raise PreregBlockError(f"the ```prereg block is not JSON: {e}") from e
    if not isinstance(block, dict):
        raise PreregBlockError("the ```prereg block must be a JSON object")
    return block


def _typed(value, kind) -> bool:
    if kind is float:
        return isinstance(value, (int, float)) and not isinstance(value, bool)
    if kind is int:
        return isinstance(value, int) and not isinstance(value, bool)
    return isinstance(value, kind)


def validate_block(block: dict) -> list[str]:
    problems = []
    for key, kind in REQUIRED.items():
        if key not in block:
            problems.append(f"block: missing {key}")
        elif not _typed(block[key], kind):
            problems.append(f"block: {key} must be {kind.__name__}")
    extra = sorted(set(block) - set(REQUIRED) - {"secondary", "notes"})
    if extra:
        problems.append(f"block: undeclared keys {extra}")
    if problems:
        return problems
    if block["partition"] != "test":
        problems.append("block: partition must be 'test'")
    if not re.fullmatch(r"[0-9a-f]{64}", block["split_sha256"]):
        problems.append("block: split_sha256 is not a sha256")
    if block["primary_metric"] not in METRIC_NAMES:
        problems.append(f"block: primary_metric must be one of {METRIC_NAMES}")
    contenders = block["contenders"]
    if not contenders or not all(isinstance(c, str) and c for c in contenders):
        problems.append("block: contenders must be a non-empty list of ids")
    elif len(set(contenders)) != len(contenders):
        problems.append("block: contenders repeat")
    elif block["baseline"] in contenders:
        problems.append("block: the baseline is also a contender")
    d = block["decision"]
    for key, kind in DECISION_REQUIRED.items():
        if key not in d:
            problems.append(f"block: decision.{key} missing")
        elif not _typed(d[key], kind):
            problems.append(f"block: decision.{key} must be {kind.__name__}")
    if not any(p.startswith("block: decision.") for p in problems):
        if d["rule"] not in RULES:
            problems.append(f"block: decision.rule must be one of {RULES}")
        if d["multiplicity"] not in MULTIPLICITY:
            problems.append(f"block: decision.multiplicity must be one of {MULTIPLICITY}")
        if d["n_boot"] < MIN_BOOT:
            problems.append(f"block: decision.n_boot below {MIN_BOOT}")
        if not 0 < d["alpha"] <= 0.5:
            problems.append("block: decision.alpha must be in (0, 0.5]")
        if d["margin"] < 0:
            problems.append("block: decision.margin must be >= 0")
    code = block["analysis_code"]
    if not (isinstance(code.get("module"), str) and isinstance(code.get("function"), str)):
        problems.append("block: analysis_code needs module and function")
    for s in block.get("secondary", []):
        if not (isinstance(s, dict) and s.get("metric") in METRIC_NAMES and s.get("role") == "descriptive"):
            problems.append("block: each secondary needs a known metric and role 'descriptive'")
    return problems


def block_problems(text: str, *, split_sha256: str, target: str | None = None,
                   split_id: str | None = None) -> list[str]:
    try:
        block = parse_block(text)
    except PreregBlockError as e:
        return [str(e)]
    problems = validate_block(block)
    if problems:
        return problems
    if block["split_sha256"] != split_sha256:
        problems.append(f"block: split_sha256 is {block['split_sha256'][:12]}, the split is {split_sha256[:12]}")
    if target is not None and block["target"] != target:
        problems.append(f"block: target is {block['target']!r}, the run is {target!r}")
    if split_id is not None and block["split_id"] != split_id:
        problems.append(f"block: split_id is {block['split_id']!r}, the run is {split_id!r}")
    return problems
