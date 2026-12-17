"""Tasting data is opened once per stated purpose; every opening is logged, append-only."""
from __future__ import annotations

import json
from pathlib import Path

LOG = Path(__file__).resolve().parent.parent / "results" / "OPENED.jsonl"


def open_once(dataset_id: str, purpose: str, log: Path = LOG, allow_reuse: bool = False) -> None:
    """Raise if this dataset was already opened for this purpose. Reuse for a NEW purpose is
    allowed only with allow_reuse=True, and is logged either way (founder fork, see ADR)."""
    rows = [json.loads(l) for l in log.read_text().splitlines()] if log.exists() else []
    seen = [r for r in rows if r["dataset"] == dataset_id]
    if any(r["purpose"] == purpose for r in seen):
        raise PermissionError(f"{dataset_id} already opened for '{purpose}'")
    if seen and not allow_reuse:
        raise PermissionError(f"{dataset_id} already opened for {sorted({r['purpose'] for r in seen})}")
    log.parent.mkdir(parents=True, exist_ok=True)
    with open(log, "a") as f:
        f.write(json.dumps({"dataset": dataset_id, "purpose": purpose}) + "\n")
