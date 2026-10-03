"""Input conditions for every wine evaluation (LAB-PROGRAM.md section 3.3).

- C-full: every dataset field.
- C-menu (primary): what a real wine list carries. Title and type always;
  region (with country) and grape kept in the joint pattern measured on the
  menu corpus; ABV dropped (0.4% of menu lines print it).
- C-title: title and type only.

The C-menu mask is drawn once by seed and frozen beside the split, so every
contender sees the same masked rows.
"""

from __future__ import annotations

import glob
import json
from collections import Counter
from pathlib import Path

import numpy as np
import pandas as pd

from .provenance import LAB_ROOT
from .splits import SPLITS_DIR, SplitError, _digest

MENU_EXTRACTED = LAB_ROOT.parent.parent / "datasets" / "menu_corpus" / "extracted"
CONDITIONS = ("C-full", "C-menu", "C-title")
_EMPTY = (None, "", "N/A", "n/a")


def menu_presence(extracted: Path = MENU_EXTRACTED) -> dict:
    """Joint presence of region and grape on printed list lines, plus per-field fill rates."""
    joint, fill, n = Counter(), Counter(), 0
    for f in sorted(glob.glob(str(extracted / "*.json"))):
        if f.endswith("manifest.json"):
            continue
        for w in json.loads(Path(f).read_text())["wines"]:
            n += 1
            r, g = w.get("region") not in _EMPTY, w.get("grape_variety") not in _EMPTY
            joint[(r, g)] += 1
            for k in ("producer", "region", "vintage", "grape_variety", "abv"):
                if w.get(k) not in _EMPTY:
                    fill[k] += 1
    return {"entries": n, "fill": {k: round(fill[k] / n, 4) for k in ("producer", "region", "vintage", "grape_variety", "abv")},
            "joint": {f"region={int(r)},grape={int(g)}": round(joint[(r, g)] / n, 4) for r in (0, 1) for g in (0, 1)}}


def draw_mask(ids: pd.Series, joint: dict, seed: int) -> dict[str, dict]:
    pats = [(k, v) for k, v in sorted(joint.items())]
    p = np.array([v for _, v in pats]) / sum(v for _, v in pats)
    pick = np.random.default_rng(seed).choice(len(pats), size=len(ids), p=p)
    out = {}
    for i, k in zip(sorted(ids), pick):
        r, g = (int(x.split("=")[1]) for x in pats[k][0].split(","))
        out[i] = {"region": bool(r), "grape": bool(g)}
    return out


def freeze_mask(mask_id: str, ids: pd.Series, joint: dict, *, seed: int, splits_dir: Path = SPLITS_DIR) -> dict:
    body = {"mask_id": mask_id, "seed": seed, "joint": joint, "rows": draw_mask(ids, joint, seed)}
    manifest = {**body, "sha256": _digest(body)}
    path = splits_dir / f"{mask_id}.json"
    if path.exists():
        frozen = json.loads(path.read_text())
        if _digest({k: frozen[k] for k in body}) != frozen["sha256"]:
            raise SplitError(f"{path}: rows do not match the recorded sha256; the mask was edited")
        if frozen["sha256"] != manifest["sha256"]:
            raise SplitError(f"{path}: a re-draw does not reproduce the frozen mask; refusing to overwrite")
        return frozen
    path.write_text(json.dumps(manifest, indent=1, sort_keys=True) + "\n")
    return manifest


def inputs(row: pd.Series, condition: str, mask: dict | None = None) -> dict:
    """The fields a contender may see for one wine under a condition."""
    if condition not in CONDITIONS:
        raise ValueError(condition)
    out = {"title": row["title"], "type": row["type"]}
    if condition == "C-title":
        return out
    keep = mask[row["url"]] if condition == "C-menu" else {"region": True, "grape": True}
    if keep["region"]:
        out["country"], out["region"] = row["country"], list(row["region"])
    if keep["grape"]:
        out["grapes"] = list(row["grapes"])
    if condition == "C-full":
        out["abv"] = row["alcohol"]
    return out
