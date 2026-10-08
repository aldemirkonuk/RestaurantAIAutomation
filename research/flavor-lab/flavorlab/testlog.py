"""The test-touch log: each target's test partition opens once, after its pre-registration is committed.

results/TEST_LOG.jsonl is append-only. Three kinds of line:
- "exposure": someone looked at a test set before its split existed (declared, never hidden);
- "open": a test partition was scored. It needs a committed pre-registration that
  names the split's sha256 and fills every required section;
- a second "open" for the same target and split is refused, unless the caller
  says `adaptive=True`, and then the line (and every number from it) carries
  "reused test, adaptive".

`new_prereg` writes the template below; `check_prereg` is what `open_test` runs. Besides the
prose sections it requires one machine-readable ```prereg block (flavorlab/prereg.py, harness
Phase C) whose split sha, target and split id match the run; flavorlab/decide.py runs its rule.
"""

from __future__ import annotations

import hashlib
import json
import re
import subprocess
from datetime import datetime, timezone
from pathlib import Path
from typing import Callable

from .prereg import block_problems
from .provenance import LAB_ROOT

LOG_PATH = LAB_ROOT / "results" / "TEST_LOG.jsonl"
PREREG_DIR = LAB_ROOT / "docs" / "prereg"
REUSED = "reused test, adaptive"

PREREG_SECTIONS = (
    "Target", "Hypothesis", "Labels", "Split", "Contenders and baselines", "Mappings",
    "Primary metric", "Decision number", "Multiplicity", "Already seen", "Stop rules", "Analysis code",
)
_HINTS = {
    "Labels": "label card id(s); for a derived card, its validation report path",
    "Split": "split id and its sha256; which partition this opens",
    "Already seen": "every earlier look at this test set, from results/TEST_LOG.jsonl and design notes",
    "Analysis code": "module path and version that will produce the numbers",
}
_PLACEHOLDER = re.compile(r"TODO|<fill>", re.I)
_BLOCK_SKELETON = '''```prereg
{"prereg_id": "<fill>", "target": "<fill>", "split_id": "<fill>", "split_sha256": "<fill>",
 "partition": "test", "label_card": "<fill>", "inputs": "<fill>", "primary_metric": "<fill>",
 "baseline": "<fill>", "contenders": ["<fill>"],
 "decision": {"rule": "paired_cluster_bootstrap", "n_boot": 10000, "seed": 0, "alpha": 0.05,
              "multiplicity": "holm", "margin": 0.0},
 "analysis_code": {"module": "<fill>", "function": "<fill>"}}
```'''


class TestLogError(RuntimeError):
    __test__ = False  # not a pytest class


def new_prereg(prereg_id: str, title: str, prereg_dir: Path = PREREG_DIR) -> Path:
    path = prereg_dir / f"{prereg_id}.md"
    if path.exists():
        raise TestLogError(f"{path} exists; a pre-registration is never rewritten, only superseded")
    body = [f"# {prereg_id}: {title}", ""]
    for s in PREREG_SECTIONS:
        body += [f"## {s}", "", f"<fill> {_HINTS.get(s, '')}".rstrip(), ""]
    body += [_BLOCK_SKELETON, ""]
    prereg_dir.mkdir(parents=True, exist_ok=True)
    path.write_text("\n".join(body))
    return path


def check_prereg(text: str, split_sha256: str, *, target: str | None = None, split_id: str | None = None) -> list[str]:
    problems = []
    parts = re.split(r"^## +(.+?)\s*$", text, flags=re.M)
    sections = {parts[i].strip(): parts[i + 1].strip() for i in range(1, len(parts) - 1, 2)}
    for s in PREREG_SECTIONS:
        if s not in sections:
            problems.append(f"missing section: {s}")
        elif not sections[s] or _PLACEHOLDER.search(sections[s]):
            problems.append(f"section not filled: {s}")
    if split_sha256 not in text:
        problems.append(f"does not name the split sha256 {split_sha256[:12]}")
    problems += block_problems(text, split_sha256=split_sha256, target=target, split_id=split_id)
    return problems


def _committed_at(path: Path) -> str | None:
    """The commit holding this exact file content, or None if it is untracked or modified."""
    rel = str(path)
    try:
        subprocess.run(["git", "-C", str(LAB_ROOT), "ls-files", "--error-unmatch", rel], check=True,
                       capture_output=True)
        if subprocess.run(["git", "-C", str(LAB_ROOT), "diff", "--quiet", "HEAD", "--", rel]).returncode:
            return None
        return subprocess.check_output(["git", "-C", str(LAB_ROOT), "log", "-1", "--format=%H", "--", rel],
                                       text=True).strip() or None
    except (subprocess.CalledProcessError, FileNotFoundError):
        return None


def read_log(log_path: Path = LOG_PATH) -> list[dict]:
    if not log_path.exists():
        return []
    return [json.loads(x) for x in log_path.read_text().splitlines() if x.strip()]


def _append(entry: dict, log_path: Path) -> dict:
    entry = {"at": datetime.now(timezone.utc).isoformat(timespec="seconds"), **entry}
    log_path.parent.mkdir(parents=True, exist_ok=True)
    with open(log_path, "a") as fh:
        fh.write(json.dumps(entry, sort_keys=True) + "\n")
    return entry


def record_exposure(dataset_id: str, what: str, by: str, log_path: Path = LOG_PATH) -> dict:
    return _append({"event": "exposure", "dataset_id": dataset_id, "what": what, "by": by}, log_path)


def open_test(target: str, split_id: str, split_sha256: str, prereg: Path, *, adaptive: bool = False,
              log_path: Path = LOG_PATH, committed_at: Callable[[Path], str | None] = _committed_at) -> dict:
    prior = [e for e in read_log(log_path)
             if e["event"] == "open" and e["target"] == target and e["split_id"] == split_id]
    if prior and not adaptive:
        raise TestLogError(f"{target}: test partition of {split_id} was opened at {prior[0]['at']}; "
                           f"a fresh holdout is needed, or pass adaptive=True and report '{REUSED}'")
    if not prereg.exists():
        raise TestLogError(f"{prereg}: no pre-registration")
    text = prereg.read_text()
    problems = check_prereg(text, split_sha256, target=target, split_id=split_id)
    if problems:
        raise TestLogError(f"{prereg}: " + "; ".join(problems))
    commit = committed_at(prereg)
    if not commit:
        raise TestLogError(f"{prereg}: not committed as it stands; commit the pre-registration before the test opens")
    return _append({"event": "open", "target": target, "split_id": split_id, "split_sha256": split_sha256,
                    "prereg": str(prereg.relative_to(LAB_ROOT)) if prereg.is_relative_to(LAB_ROOT) else str(prereg),
                    "prereg_sha256": hashlib.sha256(text.encode()).hexdigest(), "prereg_commit": commit,
                    "flag": REUSED if prior else None}, log_path)
