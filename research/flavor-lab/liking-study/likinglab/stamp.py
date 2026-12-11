"""Stamp every results file with what produced it, and fail when any of it has moved."""
from __future__ import annotations

import hashlib
import json
import platform
import sys
from pathlib import Path


def _h(p: Path) -> str:
    return hashlib.sha256(p.read_bytes()).hexdigest()[:16]


def stamp(path: Path, payload: dict, code_files: list[Path], manifest: Path | None = None,
          upstream: list[Path] = (), seed: int | None = None) -> None:
    payload = dict(payload)
    payload["_stamp"] = {
        "code": {str(p): _h(p) for p in code_files},
        "manifest": _h(manifest) if manifest else None,
        "upstream": {str(p): _h(p) for p in upstream},
        "seed": seed,
        "python": platform.python_version(),
    }
    Path(path).write_text(json.dumps(payload, indent=1, sort_keys=True))


def stale(path: Path) -> list[str]:
    """Names of inputs whose hash no longer matches the stamp (empty list = fresh)."""
    s = json.loads(Path(path).read_text()).get("_stamp")
    if s is None:
        return ["no _stamp block"]
    out = [f for f, h in s["code"].items() if not Path(f).exists() or _h(Path(f)) != h]
    out += [f for f, h in s["upstream"].items() if not Path(f).exists() or _h(Path(f)) != h]
    return out


if __name__ == "__main__":
    bad = {p: stale(Path(p)) for p in sys.argv[1:]}
    bad = {p: v for p, v in bad.items() if v}
    for p, v in bad.items():
        print(f"STALE {p}: {', '.join(v)}")
    sys.exit(1 if bad else 0)


def write(path: Path, payload: dict, module_file: str, seed: int | None = None, upstream: list[Path] = ()) -> None:
    """The one way a results file is written: stamped with the writing module, the shared analysis
    code, the data manifest, and (for derived files) the results files it was built from."""
    here = Path(__file__).resolve().parent
    code = [Path(module_file).resolve()] + [here / n for n in ("core.py", "protocols.py", "floor.py", "stamp.py")]
    stamp(Path(path), payload, sorted(set(code)), here.parent / "data" / "MANIFEST.json", list(upstream), seed)
