"""Run attestation: which code and which data produced a number (harness Phase B, ADR 0263 ruling 30).

Closes gap G1 of docs/evidence/routes/harness.md: a run record used to hold target, cards,
split sha, value and flag, but nothing saying which commit or which input bytes made it.
`attest()` adds that, and refuses a test partition when it cannot say:
- the lab tree must be committed and clean (`+dirty` is never test evidence);
- every card in the label and feature lineage must carry a sha256, either on its card or
  through the source pin in flavorlab/sources.py.
An unreadable git state counts as dirty: absence is never reported as health.

Dev and instrument runs are attested too, but not refused; their record says `+dirty`.
"""

from __future__ import annotations

import platform
import subprocess
from importlib import metadata
from pathlib import Path
from typing import Callable, Iterable

from .provenance import LAB_ROOT, DatasetCard, sha256_of
from .sources import SOURCES

REPO_ROOT = LAB_ROOT.parent.parent
LIBRARIES = ("numpy", "pandas", "scikit-learn", "scipy")


class AttestationError(RuntimeError):
    pass


def code_state(repo: Path = REPO_ROOT, lab: Path = LAB_ROOT) -> dict:
    """Full HEAD sha, and whether the lab tree differs from it (untracked files count)."""
    try:
        head = subprocess.check_output(["git", "-C", str(repo), "rev-parse", "HEAD"], text=True,
                                       stderr=subprocess.DEVNULL).strip()
        dirty = subprocess.check_output(["git", "-C", str(repo), "status", "--porcelain", "--", str(lab)],
                                        text=True, stderr=subprocess.DEVNULL).strip()
    except (subprocess.CalledProcessError, FileNotFoundError):
        return {"commit": None, "dirty": True}
    return {"commit": head or None, "dirty": bool(dirty)}


def _closure(card_ids: Iterable[str], cards: dict[str, DatasetCard]) -> list[str]:
    seen: list[str] = []
    stack = list(card_ids)
    while stack:
        cid = stack.pop()
        if cid in seen:
            continue
        seen.append(cid)
        stack.extend(cards[cid].parents if cid in cards else [])
    return sorted(seen)


def input_shas(card_ids: Iterable[str], cards: dict[str, DatasetCard]) -> dict[str, dict | None]:
    """Each card in the lineage closure -> its bytes' sha256 and where that sha comes from, or None."""
    out: dict[str, dict | None] = {}
    for cid in _closure(card_ids, cards):
        card = cards.get(cid)
        if card is not None and card.sha256:
            out[cid] = {"sha256": card.sha256, "basis": "card"}
        elif cid in SOURCES:
            out[cid] = {"files": {f.name: f.sha256 for f in SOURCES[cid].files}, "basis": "source_pin"}
        else:
            out[cid] = None
    return out


def library_versions() -> dict[str, str | None]:
    out: dict[str, str | None] = {"python": platform.python_version()}
    for lib in LIBRARIES:
        try:
            out[lib] = metadata.version(lib)
        except metadata.PackageNotFoundError:
            out[lib] = None
    return out


def attest(card_ids: Iterable[str], cards: dict[str, DatasetCard], *, partition: str, seed: int | None,
           instrument_test: bool = False, code: Callable[[], dict] = code_state, files: Iterable[Path] = ()) -> dict:
    """The record's attestation block; raises before anything is opened when a test run cannot be attested.

    `files` are other inputs read at run time (a split manifest, a mask); each is hashed as it is now,
    and a missing one is unpinned.
    """
    state = code()
    shas = input_shas(card_ids, cards)
    for f in files:
        f = Path(f)
        key = f"file:{f.relative_to(LAB_ROOT) if f.is_relative_to(LAB_ROOT) else f}"
        shas[key] = {"sha256": sha256_of(f), "basis": "file"} if f.is_file() else None
    if partition == "test" and not instrument_test:
        if not state["commit"] or state["dirty"]:
            raise AttestationError("a test partition is scored only from a committed, clean lab tree "
                                   f"(commit {state['commit'] or 'unreadable'}, dirty={state['dirty']})")
        unpinned = sorted(k for k, v in shas.items() if v is None)
        if unpinned:
            raise AttestationError(f"a test partition needs every input pinned by sha256; unpinned: {unpinned}")
    commit = state["commit"] or "unknown"
    return {"code_commit": commit + ("+dirty" if state["dirty"] else ""), "input_shas": shas, "seed": seed,
            "libraries": library_versions()}
