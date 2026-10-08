"""Hosts the lab must never call (ADR 0263 rulings 21 and 26).

Open-Meteo's hosted API is free for non-commercial use only, and Vivino's terms
forbid scraping. A call starts with the host written in source, so the guard is
static: no lab module or exporter may name either one.
"""
import re
from pathlib import Path

LAB = Path(__file__).resolve().parents[1]
FORBIDDEN = re.compile(r"[a-z0-9.-]*api\.open-meteo\.com|vivino\.com", re.I)
SCANNED = ("flavorlab", "sql")


def _hits(root: Path = LAB) -> list[str]:
    out = []
    for d in SCANNED:
        if not (root / d).is_dir():
            continue
        for p in sorted((root / d).rglob("*.py")):
            for n, line in enumerate(p.read_text(encoding="utf-8").splitlines(), 1):
                if FORBIDDEN.search(line):
                    out.append(f"{p.relative_to(root).as_posix()}:{n}")
    return out


def test_lab_source_names_no_forbidden_host():
    assert _hits() == []


def test_the_guard_sees_a_planted_host(tmp_path):
    (tmp_path / "flavorlab").mkdir()
    (tmp_path / "flavorlab" / "x.py").write_text(
        'A = "https://archive-api.open-meteo.com/v1/archive"\nB = 1\nC = "WWW.Vivino.com"\n')
    (tmp_path / "flavorlab" / "adapters").mkdir()
    (tmp_path / "flavorlab" / "adapters" / "z.py").write_text('V = "vivino.com/api"\n')
    (tmp_path / "sql").mkdir()
    (tmp_path / "sql" / "y.py").write_text('U = "https://api.open-meteo.com/v1/forecast"\n')
    assert _hits(tmp_path) == [
        "flavorlab/adapters/z.py:1", "flavorlab/x.py:1", "flavorlab/x.py:3", "sql/y.py:1"]
