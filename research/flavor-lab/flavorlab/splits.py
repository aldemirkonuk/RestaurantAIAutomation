"""Frozen, hashed dev/test splits.

A split is drawn once, by seed, before any model runs, and written to
splits/<split_id>.json with a sha256 over its canonical content. Every later
use loads it through `load_split`, which refuses a manifest whose rows no longer
match its hash or whose source file has changed. Re-freezing an existing split
never overwrites it: the new draw must reproduce the frozen one exactly.
"""

from __future__ import annotations

import hashlib
import json
from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.model_selection import StratifiedGroupKFold

from .provenance import LAB_ROOT

SPLITS_DIR = LAB_ROOT / "splits"
N_FOLDS = 10  # dev takes 3 of 10 folds: 30 / 70


class SplitError(RuntimeError):
    pass


def _digest(body: dict) -> str:
    return hashlib.sha256(json.dumps(body, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def draw(ids: pd.Series, groups: pd.Series, strata: pd.Series, seed: int, dev_folds: int = 3) -> dict[str, str]:
    """Stratified group split: every group lands wholly in dev or wholly in test."""
    folds = StratifiedGroupKFold(n_splits=N_FOLDS, shuffle=True, random_state=seed)
    part = np.empty(len(ids), dtype=object)
    for k, (_, te) in enumerate(folds.split(np.zeros(len(ids)), strata.to_numpy(), groups.to_numpy())):
        part[te] = "dev" if k < dev_folds else "test"
    return dict(zip(ids.tolist(), part.tolist()))


def freeze(split_id: str, ids: pd.Series, groups: pd.Series, strata: pd.Series, *, seed: int, source_sha256: str,
           method: str, splits_dir: Path = SPLITS_DIR) -> dict:
    assignment = draw(ids, groups, strata, seed)
    body = {"split_id": split_id, "seed": seed, "method": method, "source_sha256": source_sha256,
            "rows": {i: {"partition": assignment[i], "group": g} for i, g in zip(ids, groups)}}
    manifest = {**body, "sha256": _digest(body),
                "counts": {p: sum(1 for v in assignment.values() if v == p) for p in ("dev", "test")},
                "groups": int(groups.nunique())}
    path = splits_dir / f"{split_id}.json"
    if path.exists():
        frozen = load_split(split_id, source_sha256, splits_dir)
        if frozen["sha256"] != manifest["sha256"]:
            raise SplitError(f"{path}: a re-draw does not reproduce the frozen split; refusing to overwrite")
        return frozen
    splits_dir.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(manifest, indent=1, sort_keys=True) + "\n")
    return manifest


def load_split(split_id: str, source_sha256: str, splits_dir: Path = SPLITS_DIR) -> dict:
    path = splits_dir / f"{split_id}.json"
    if not path.exists():
        raise SplitError(f"{path}: no frozen split")
    m = json.loads(path.read_text())
    body = {k: m[k] for k in ("split_id", "seed", "method", "source_sha256", "rows")}
    if _digest(body) != m["sha256"]:
        raise SplitError(f"{path}: rows do not match the recorded sha256; the split was edited")
    if m["source_sha256"] != source_sha256:
        raise SplitError(f"{path}: drawn from source {m['source_sha256'][:12]}, not {source_sha256[:12]}")
    return m


def partition_mask(manifest: dict, ids: pd.Series, partition: str) -> np.ndarray:
    rows = manifest["rows"]
    missing = [i for i in ids if i not in rows]
    if missing:
        raise SplitError(f"{len(missing)} ids are not in split {manifest['split_id']}")
    return np.array([rows[i]["partition"] == partition for i in ids])
