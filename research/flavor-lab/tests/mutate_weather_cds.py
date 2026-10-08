"""Mutation check for tests/test_weather_cds.py: every mutation must turn the suite RED.

Run from the lab root: `python3.11 tests/mutate_weather_cds.py`. Every mutant goes into a
private copy of the files the suite needs (a fresh directory under the snapshot directory),
never into the lab: the lab is only read. An earlier version mutated the module in place
behind one shared snapshot file, and two overlapping runs left a mutant in the untracked
module. In-place mutants also turned other sessions' test runs red. The directory defaults
to the build session's scratchpad; FLAVORLAB_MUT_DIR moves it. The copy is removed after a
clean run and kept for a look otherwise.
The unmutated suite must pass first, or every mutant would look killed. The lab's files are
hashed before and after, so an edit made during the run (whose verdicts it would make stale)
fails the run.
Not mutated, on purpose: the mean of daily means against the plain hourly mean. Every
window is refused unless all its days hold all 24 hours, so the two are equal (equivalent
mutant).
"""
import hashlib, os, shutil, subprocess, sys, tempfile
from pathlib import Path

LAB = Path(__file__).resolve().parents[1]
SNAP_DIR = Path(os.environ.get(
    "FLAVORLAB_MUT_DIR",
    "/private/tmp/claude-501/-Users-aldemirkonuk-Projects-restaurant-ai-automation/"
    "fce0db18-3e9b-4036-b58b-67a238d50d85/scratchpad/cds_build"))
FILES = {"wc": "flavorlab/weather_cds.py", "cli": "flavorlab/__main__.py", "mut": "tests/mutate_weather_cds.py"}
COPY = ("flavorlab", "tests/test_weather_cds.py", "tests/mutate_weather_cds.py", "pytest.ini", ".gitignore")
DEG = '"t2m_c", date(year, 4, 1), date(year, 9, 30)'
HR = "frame, date(year, 8, 1), date(year, 9, 30)"
# (name, text, replacement) mutates weather_cds.py; a fourth item names another file in FILES.
M = [
   ("degrees from May", DEG, DEG.replace("(year, 4, 1)", "(year, 5, 1)")),
   ("degrees to Aug 31", DEG, DEG.replace("(year, 9, 30)", "(year, 8, 31)")),
   ("degrees to Oct 1", DEG, DEG.replace("(year, 9, 30)", "(year, 10, 1)")),
   ("hrain from Jul", HR, HR.replace("(year, 8, 1)", "(year, 7, 1)")),
   ("hrain to Aug 31", HR, HR.replace("(year, 9, 30)", "(year, 8, 31)")),
   ("wrain Oct of the vintage", "date(year - 1, 10, 1)", "date(year, 10, 1)"),
   ("wrain from Nov", "date(year - 1, 10, 1)", "date(year - 1, 11, 1)"),
   ("wrain to Feb 28", "date(year, 3, 31)", "date(year, 2, 28)"),
   ("wrain to Mar 30", "date(year, 3, 31)", "date(year, 3, 30)"),
   ("precip counts d0 00:00", "first = _midnight(d0) + HOUR", "first = _midnight(d0)"),
   ("precip drops the midnight after", "last = _midnight(d1 + DAY)", "last = _midnight(d1) + 23 * HOUR"),
   ("temperature 01..00", "_window(frame, col, _midnight(d0), _midnight(d1) + 23 * HOUR)",
    "_window(frame, col, _midnight(d0) + HOUR, _midnight(d1 + DAY))"),
   ("temperature 00..22", "_midnight(d1) + 23 * HOUR)", "_midnight(d1) + 22 * HOUR)"),
   ("kelvin offset 273", "K_OFFSET = 273.15", "K_OFFSET = 273.0"),
   ("mm factor 100", "M_TO_MM = 1000.0", "M_TO_MM = 100.0"),
   ("kelvin unchecked", "if not ok.between(K_MIN, K_MAX).all():", "if False:"),
   ("metres unchecked", "if not ok.between(0.0, TP_MAX_M).all():", "if False:"),
   ("negative tp allowed", "ok.between(0.0, TP_MAX_M)", "ok.between(-1.0, TP_MAX_M)"),
   ("snap truncates", "return math.floor(x / GRID + 0.5) * GRID + 0.0", "return math.floor(x / GRID) * GRID + 0.0"),
   ("snap toward zero", "return math.floor(x / GRID + 0.5) * GRID + 0.0", "return int(x / GRID + 0.5) * GRID + 0.0"),
   ("half-degree grid", "GRID = 0.25", "GRID = 0.5"),
   ("midpoint allowed", "return abs(frac - 0.5) < 1e-9", "return False"),
   ("antimeridian allowed", "if abs(_snap(self.lon)) == 180:", "if False:"),
   ("refusal at equal", "if est.bytes > approved_bytes:", "if est.bytes >= approved_bytes:"),
   ("no refusal", "if est.bytes > approved_bytes:", "if False:"),
   ("no cache hit", "if path.exists() and side.exists():", "if False:"),
   ("sha unchecked on hit", 'if meta.get("sha256") == sha256_of(path) and', "if True and"),
   ("missing hours ignored", "if missing:", "if False:"),
   ("absent hours unseen", "s = frame[col].reindex(want)", "s = frame[col].loc[first:last]"),
   ("cdsapi imported eagerly", "\nimport pandas as pd\n", "\nimport cdsapi\nimport pandas as pd\n"),
   ("cdsapi imported before the factory", "client = (client_factory or _cds_client)()",
    "import cdsapi; client = (client_factory or _cds_client)()"),
   ("sidecar sha of the payload", '"sha256": sha256_of(path), "bytes"', '"sha256": payload_sha, "bytes"'),
   ("zip unread", "if not zipfile.is_zipfile(part):", "if True:"),
   ("licence unmapped", 'if status == 403 and "licen" in text.lower():', "if False:"),
   ("auth unmapped", "if status == 401:", "if False:"),
   ("missing credentials unmapped", 'if text.startswith("Missing/incomplete configuration file"):', "if False:"),
   ("original error chained", "raise mapped from None", "raise mapped from e"),
   ("part kept on error", "part.unlink(missing_ok=True)", "pass"),
   ("root unguarded", "if r != base and base not in r.parents:", "if False:"),
   ("variable order kept", 'object.__setattr__(self, "variables", tuple(v for v in VARIABLES if v in vs))',
    'object.__setattr__(self, "variables", vs)'),
   ("key unsorted", "sort_keys=True,\n", "sort_keys=False,\n"),
   ("netcdf asked", '"data_format": "csv"}', '"data_format": "netcdf"}'),
   ("served point unchecked", "> 1e-6 for s, p in zip(got, point)", "> 1e6 for s, p in zip(got, point)"),
   ("moving coordinates kept", "if any(s.nunique(dropna=False) != 1 for s in got):", "if False:"),
   ("duplicates kept", "if times.duplicated().any():", "if False:"),
   ("off-hour kept", 'if (times != times.dt.floor("h")).any():', "if False:"),
   ("1939 allowed", "FIRST_DATE = date(1940, 1, 1)", "FIRST_DATE = date(1939, 1, 1)"),
   ("latency off", "LATENCY_DAYS = 7", "LATENCY_DAYS = 0"),
   ("estimate per value", "VALUE_BYTES = 20", "VALUE_BYTES = 2"),
   ("client loud", "cdsapi.Client(quiet=True, progress=False", "cdsapi.Client(quiet=False, progress=False"),
   ("raw left writable", "path.chmod(0o444)", "pass"),
   # Audit 2026-10-03 survivors (A01-A23): each was green against the earlier suite.
   ("A01 retry bound 500", "RETRY_MAX = 5      # per HTTP call", "RETRY_MAX = 500    # per HTTP call"),
   ("A02 sidecar bytes of the zip", '"sha256": sha256_of(path), "bytes": path.stat().st_size,',
    '"sha256": sha256_of(path), "bytes": payload_bytes,'),
   ("A03 sidecar request unchecked",
    'if meta.get("sha256") == sha256_of(path) and meta.get("request_dict") == req.request_dict():',
    'if meta.get("sha256") == sha256_of(path):'),
   ("A04 zip of one netcdf kept", 'if len(members) != 1 or not members[0].lower().endswith(".csv"):',
    "if len(members) != 1:"),
   ("A05 plan never cached", '"cache_path": shown, "cached": path.exists(),', '"cache_path": shown, "cached": False,'),
   ("A06 naive retrieved_at allowed", "if retrieved_at is not None and retrieved_at.tzinfo is None:", "if False:"),
   ("A07 unwritten part unseen", "    if not part.exists():\n        raise UnexpectedPayload",
    "    if False:\n        raise UnexpectedPayload"),
   ("A08 latency on the local date", "return datetime.now(timezone.utc).date()", "return date.today()"),
   ("A09 attribution year from now", '"attribution": ATTRIBUTION.format(year=when.year),',
    '"attribution": ATTRIBUTION.format(year=datetime.now(timezone.utc).year),'),
   ("A10 retrieved_at kept local", "when = (retrieved_at or datetime.now(timezone.utc)).astimezone(timezone.utc)",
    "when = (retrieved_at or datetime.now(timezone.utc))"),
   ("A11 kelvin floor 11", "K_MIN, K_MAX = 170.0, 340.0", "K_MIN, K_MAX = 11.0, 340.0"),
   ("A12 tp ceiling 1.9", "TP_MAX_M = 0.5 ", "TP_MAX_M = 1.9 "),
   ("A13 status from the text only", 'status = getattr(getattr(e, "response", None), "status_code", None)\n    if status is None:',
    "status = None\n    if status is None:"),
   ("A14 one string unrefused", "        if isinstance(self.variables, str):\n            raise TypeError",
    "        if False:\n            raise TypeError"),
   ("A15 midpoint tolerance 1e-3", "return abs(frac - 0.5) < 1e-9", "return abs(frac - 0.5) < 1e-3"),
   ("A16 zip folders counted", 'members = [n for n in z.namelist() if not n.endswith("/")]', "members = z.namelist()"),
   ("A17 plan path absolute", "shown = str(path.relative_to(LAB_ROOT))", "shown = str(path)"),
   ("A20 served latitude unchecked", "for s, p in zip(got, point)):", "for s, p in zip(got[1:], point[1:])):"),
   ("A23 client versions blank", "        return version(dist)\n", "        return None\n"),
   # Audit 2026-10-03 code fixes.
   ("TW-1 P0-1 point moved east", "P0_1_POINT = (44.83, -0.69)", "P0_1_POINT = (44.84, -0.58)"),
   ("TW-1 P0-1 cell flag always on", '"is_p0_1_cell": (lat, lon) == P0_1_CELL,', '"is_p0_1_cell": True,'),
   ("TW-2 plan hides the vintages", '"complete_vintages": complete_vintages(req),', '"complete_vintages": None,'),
   ("TW-2 vintages ignore the variables", "if variable in req.variables:", "if True:"),
   ("TW-3 blank coordinates allowed", "if any(s.isna().any() for s in got):", "if False:"),
   ("S1 approval unchecked", "if not (math.isfinite(approved_bytes) and approved_bytes > 0):", "if False:"),
   ("S1 inf approval allowed", "if not (math.isfinite(approved_bytes) and approved_bytes > 0):",
    "if not (approved_bytes > 0):"),
   ("S1 zero approval reaches the size check", "if not (math.isfinite(approved_bytes) and approved_bytes > 0):",
    "if not math.isfinite(approved_bytes):"),
   ("S1 CLI approval unchecked", "if not (math.isfinite(args.approved_mb) and args.approved_mb > 0):", "if False:",
    "cli"),
   ("S3 payload size unchecked", "if payload_bytes > approved_bytes:", "if False:"),
   ("S3 unzipped size unchecked", "if size > limit:", "if False:"),
   ("S4 unknown error re-raised", "mapped = _access_error(e) or _retold(e)", "mapped = _access_error(e) or e"),
   ("S4 error text echoed", '" (its text is withheld: it can hold the key)"', 'f": {e}"'),
   ("S4 server traceback kept", 'for k in ("title", "detail")', 'for k in ("title", "traceback", "detail")'),
   ("S4 client warnings uncaught", "with warnings.catch_warnings(record=True) as caught:",
    'with __import__("contextlib").nullcontext([]) as caught:'),
   ("S4 client warning text echoed", "its text is withheld (it can hold the key)\",",
    'its text is withheld (it can hold the key): {w.message}",'),
   ("S2 lab mutated in place", "    work = _copy(lab, snap_dir)\n", "    work = Path(lab)\n", "mut"),
]
CMD = [sys.executable, "-m", "pytest", "-q", "-x", "-p", "no:cacheprovider", "tests/test_weather_cds.py"]
ENV = {**os.environ, "OMP_NUM_THREADS": "1", "PYTHONDONTWRITEBYTECODE": "1"}  # a stale .pyc would hide a mutant


def _sha(p: Path) -> str:
    return hashlib.sha256(p.read_bytes()).hexdigest()


def _copy(lab: Path, snap_dir: Path) -> Path:
    """A fresh private copy of what the suite reads, at <run dir>/lab; two runs never share a file.

    pytest's temp dir goes beside it, at <run dir>/pytest-tmp: inside the copy it would sit under
    the copy's LAB_ROOT, which the suite's paths assume it is not.
    """
    Path(snap_dir).mkdir(parents=True, exist_ok=True)
    work = Path(tempfile.mkdtemp(prefix="mut-weather-", dir=snap_dir)).resolve() / "lab"
    for rel in COPY:
        src, dst = Path(lab) / rel, work / rel
        if src.is_dir():
            shutil.copytree(src, dst, ignore=shutil.ignore_patterns("__pycache__"))
        else:
            dst.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(src, dst)
    return work


def run(lab: Path, snap_dir: Path, mutants) -> list[tuple[str, str]]:
    """Each mutant applied to a private copy of `lab`, the suite run there, and the copy's file put back."""
    work = _copy(lab, snap_dir)
    texts = {k: (work / f).read_text() for k, f in FILES.items() if (work / f).exists()}
    for name, a, b, *key in mutants:
        if texts.get(key[0] if key else "wc", "").count(a) != 1:
            raise RuntimeError(f"{name}: the target text is gone or repeated")
    cmd = CMD + [f"--basetemp={work.parent / 'pytest-tmp'}"]
    if subprocess.run(cmd, cwd=work, capture_output=True, env=ENV).returncode != 0:
        raise RuntimeError(f"the unmutated suite is red in {work}")
    res = []
    for name, a, b, *key in mutants:
        k = key[0] if key else "wc"
        target = work / FILES[k]
        target.write_text(texts[k].replace(a, b))
        try:
            r = subprocess.run(cmd, cwd=work, capture_output=True, env=ENV)
        finally:
            target.write_text(texts[k])
        res.append((name, "RED" if r.returncode else "survived"))
    if work.parent.parent == Path(snap_dir).resolve() and all(v == "RED" for _, v in res):
        shutil.rmtree(work.parent)
    return res


def main() -> int:
    watched = [LAB / f for f in FILES.values()] + [LAB / "tests" / "test_weather_cds.py"]
    before = {p: _sha(p) for p in watched}
    res = run(LAB, SNAP_DIR, M)
    same = {p: _sha(p) for p in watched} == before
    print("\n".join(f"{n}: {v}" for n, v in res))
    print(f"mutations: {len(res)}, RED: {sum(v == 'RED' for _, v in res)}")
    print("lab unchanged during the run:", same)
    print("survivors:", sum(v != "RED" for _, v in res))  # must be 0
    return 0 if same and all(v == "RED" for _, v in res) else 1


if __name__ == "__main__":
    sys.exit(main())
