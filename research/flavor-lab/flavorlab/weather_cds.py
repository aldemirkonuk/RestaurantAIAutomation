"""ERA5 hourly point series from the Copernicus CDS, and the three vintage-window features (lab only).

The value track needs DEGREES, HRAIN and WRAIN per vintage (VALUE-PROGRAM.md P0-1, line 173).
Under ADR 0263 ruling 26 that weather is read from the CDS, never from a hosted
mirror. This module computes weather features only. It never touches a label and
never computes a correlation: P0-1's bars are set before its weather is read.

- Dataset `reanalysis-era5-single-levels-timeseries`, DOI 10.24381/1cf1ad76, CC-BY 4.0
  [ERA-X][OVERVIEW][CC-BY]. It is an experimental entry that "may be temporarily disabled
  or completely deprecated at any point" [PUG], and "the formats and structure of the
  data files are subject to change" [PUG]. The parser is therefore strict, and fails
  rather than guesses.
- `plan` (the CLI default) makes no network call. `fetch` downloads only when the size
  estimate is under the bytes the founder approved (a positive, finite number), and only
  when the file is not already cached. Nothing here caps the bytes in transit, so the
  payload's real size is checked again before anything is cached. It imports `cdsapi`
  inside the function, so the suite runs without it. It never reads the rc file itself,
  never logs, and never echoes a key: a client error or warning it cannot map is retold
  without its text, since requests can put a header value, the key included, in one.
- P0-1's pre-registered cell is `P0_1_CELL`; `plan` says whether a request is on it.
- A location is rounded to the nearest point of the 0.25 degree grid [PUG]. The
  tie-break at an exact midpoint is undocumented, so a midpoint is refused. The request
  sends the snapped node itself, so the server's own rounding is the identity.
- Times are UTC [CKB]. tp at valid time t is the accumulation over (t-1h, t] [CKB], so
  the precipitation of days d0..d1 is valid times d0 01:00 through (d1+1) 00:00. The
  time-series entry keeping that convention is inferred, not stated [PUG].
- CSV column names are UNVERIFIED (no official sample). `load_hourly` accepts the time
  column under valid_time, time or date, as a third-party parser of this dataset does
  [3P-CSV], reads t2m/d2m/tp by ERA5 short name, and refuses anything else.
- Out of scope: Southern Hemisphere vintages, whose growing season straddles the year,
  and any window other than the three below.

[ERA-X]    https://era-explorer.climate.copernicus.eu/notebooks/content/precipitation/precip_annual_timeseries.html
[OVERVIEW] https://cds.climate.copernicus.eu/datasets/reanalysis-era5-single-levels-timeseries?tab=overview
[PUG]      https://confluence.ecmwf.int/pages/viewpage.action?pageId=505390919 (v19, 2026-08-05)
[CKB]      https://confluence.ecmwf.int/display/CKB/ERA5%3A+data+documentation
[CC-BY]    https://forum.ecmwf.int/t/cc-by-licence-to-replace-licence-to-use-copernicus-products-on-02-july-2025/13464
[HOWTO]    https://cds.climate.copernicus.eu/how-to-api
[3P-CSV]   https://raw.githubusercontent.com/jasonstillchasin/does-weather-still-move-markets/main/src/weather/data/era5_cds.py
"""

from __future__ import annotations

import hashlib
import json
import math
import os
import re
import warnings
import zipfile
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Callable, NamedTuple

import pandas as pd

from .provenance import LAB_ROOT, sha256_of

DATASET = "reanalysis-era5-single-levels-timeseries"
DOI = "10.24381/1cf1ad76"
LICENCE = "CC-BY-4.0"
GRID = 0.25  # degrees; wave variables use 0.5 and are not requested here [PUG]
FIRST_DATE = date(1940, 1, 1)
LATENCY_DAYS = 7  # ERA5 lags "about 5 days" [OVERVIEW]; a later end would cache a part-delivered series
RAW_DIR = LAB_ROOT / "data" / "raw" / "era5_cds"  # gitignored by data/raw/
DATASET_PAGE = "https://cds.climate.copernicus.eu/datasets/" + DATASET
HOW_TO_API = "https://cds.climate.copernicus.eu/how-to-api"
NOTE = "ERA5 reanalysis via Copernicus CDS; cite Copernicus"
# Built from the DOI's DataCite record (creator C3S, publisher ECMWF, 2025); the wording is inferred.
CITATION = ("C3S (2025): ERA5 hourly time-series data on single levels from 1940 to present. "
            "ECMWF. DOI " + DOI)
ATTRIBUTION = ("Generated using Copernicus Climate Change Service information {year}. Neither the European "
               "Commission nor ECMWF is responsible for any use that may be made of the Copernicus "
               "information or data it contains.")

# Exact CDS names [PUG Table 1], in the order every request lists them, and the CSV short names.
VARIABLES = ("2m_temperature", "2m_dewpoint_temperature", "total_precipitation")
SHORT = {"t2m": "2m_temperature", "d2m": "2m_dewpoint_temperature", "tp": "total_precipitation"}
DEFAULT_VARIABLES = ("2m_temperature", "total_precipitation")

# VALUE-PROGRAM.md P0-1 pre-registers "the ERA5 cell nearest 44.83N 0.69W, that is 44.75N 0.75W".
# Bordeaux city (44.84, -0.58) snaps one column east, to (44.75, -0.5): not this cell.
P0_1_POINT = (44.83, -0.69)
P0_1_CELL = (44.75, -0.75)

# The size estimate overshoots on purpose: refusing early is the safe side of an unknown layout.
HEADER_BYTES = 64
ROW_BYTES = 40     # a time stamp with a UTC offset, the snapped coordinates, commas, newline
VALUE_BYTES = 20   # a float64 printed in full (up to 19 characters) and its comma
RETRY_MAX = 5      # per HTTP call, 120 s apart; the client's default 500 can block about 16 h [inferred]


def _utc_today() -> date:
    return datetime.now(timezone.utc).date()


def _on_midpoint(x: float) -> bool:
    frac = x / GRID - math.floor(x / GRID)
    return abs(frac - 0.5) < 1e-9


def _snap(x: float) -> float:
    return math.floor(x / GRID + 0.5) * GRID + 0.0


@dataclass(frozen=True)
class PointRequest:
    """One grid cell's hourly series over [start, end]; validated when built, so a bad request never leaves."""

    lat: float
    lon: float
    start: date
    end: date
    variables: tuple = DEFAULT_VARIABLES

    def __post_init__(self):
        for name, v, lim in (("lat", self.lat, 90), ("lon", self.lon, 180)):
            if isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v):
                raise ValueError(f"{name} {v!r} is not a finite number")
            if not -lim <= v <= lim:
                raise ValueError(f"{name} {v} is outside [-{lim}, {lim}]")
            if _on_midpoint(v):
                raise ValueError(f"{name} {v} is exactly between two {GRID} degree grid lines; the CDS's "
                                 "tie-break is undocumented, so move it off the midpoint")
        if abs(_snap(self.lon)) == 180:
            raise ValueError(f"lon {self.lon} snaps to the antimeridian, whose grid column (180 or -180) "
                             "is undocumented")
        for name, d in (("start", self.start), ("end", self.end)):
            if isinstance(d, datetime) or not isinstance(d, date):
                raise TypeError(f"{name} must be a datetime.date, got {d!r}")
        if self.start < FIRST_DATE:
            raise ValueError(f"start {self.start} is before ERA5's first day {FIRST_DATE}")
        if self.start > self.end:
            raise ValueError(f"start {self.start} is after end {self.end}")
        if self.end > _utc_today() - timedelta(days=LATENCY_DAYS):
            raise ValueError(f"end {self.end} is within {LATENCY_DAYS} days of today; ERA5 may not hold it yet")
        if isinstance(self.variables, str):
            raise TypeError("variables must be a tuple of CDS names, not one string")
        vs = tuple(self.variables)
        unknown = [v for v in vs if v not in VARIABLES]
        if not vs or unknown or len(set(vs)) != len(vs):
            raise ValueError(f"variables {vs!r}: need one or more distinct names from {VARIABLES}")
        object.__setattr__(self, "variables", tuple(v for v in VARIABLES if v in vs))

    def snapped_point(self) -> tuple[float, float]:
        """(lat, lon) of the grid node the CDS serves: the nearest 0.25 degree point [PUG]."""
        return _snap(self.lat), _snap(self.lon)

    def request_dict(self) -> dict:
        """The retrieve request. The date shape [start, end] is the ERA Explorer notebooks' [ERA-X]; untested."""
        lat, lon = self.snapped_point()
        return {"variable": list(self.variables),
                "location": {"longitude": lon, "latitude": lat},
                "date": [self.start.isoformat(), self.end.isoformat()],
                "data_format": "csv"}

    def cache_key(self) -> str:
        canon = json.dumps({"dataset": DATASET, "request": self.request_dict()}, sort_keys=True,
                           separators=(",", ":"))
        return hashlib.sha256(canon.encode()).hexdigest()


class Estimate(NamedTuple):
    rows: int
    bytes: int
    hours: int


def estimate(req: PointRequest) -> Estimate:
    """Size of the CSV before asking for it. An estimate (layout unverified): one row per valid time, wide."""
    hours = ((req.end - req.start).days + 1) * 24
    return Estimate(rows=hours, bytes=HEADER_BYTES + hours * (ROW_BYTES + VALUE_BYTES * len(req.variables)),
                    hours=hours)


def _root(root: Path | None) -> Path:
    base = RAW_DIR.resolve()
    r = Path(base if root is None else root).resolve()
    if r != base and base not in r.parents:
        raise ValueError(f"{r}: ERA5 files are written under {base} only")
    return r


def cache_path(req: PointRequest, root: Path | None = None) -> Path:
    return _root(root) / f"{req.cache_key()}.csv"


class NotApproved(RuntimeError):
    pass


class UnexpectedPayload(RuntimeError):
    pass


class CdsAccessError(RuntimeError):
    """The CDS turned the account away. The message names the page that fixes it and never holds the key."""


class CredentialsMissing(CdsAccessError):
    pass


class AuthFailed(CdsAccessError):
    pass


class LicenceNotAccepted(CdsAccessError):
    pass


class CdsRequestFailed(RuntimeError):
    """Any other client error, retold without its text (requests can quote a header value, the key, in it)."""


def _access_error(e: BaseException) -> CdsAccessError | None:
    """Map cdsapi's errors by status, never by echoing them (an HTTPError's response carries the token header).

    401 and 403 come as requests.HTTPError '<code> Client Error: ...' with the server's title and
    detail on later lines; a licence 403 says 'required licences not accepted' [inferred from
    forum.ecmwf.int/t/required-licences-not-accepted/6014, 2024]. A missing rc file is a plain
    Exception raised while the client is built, before any network call.
    """
    text = str(e)
    if text.startswith("Missing/incomplete configuration file"):
        return CredentialsMissing(
            "cdsapi found no CDS url and key (it reads CDSAPI_URL/CDSAPI_KEY or its own rc file; this module "
            f"reads neither). Set them up as {HOW_TO_API} describes, then run again.")
    status = getattr(getattr(e, "response", None), "status_code", None)
    if status is None:
        m = re.match(r"(\d{3}) Client Error", text)
        status = int(m.group(1)) if m else None
    if status == 401:
        return AuthFailed(
            f"The CDS rejected the API key (401). Copy the token from your CDS profile into the file {HOW_TO_API} "
            "describes, then run again. Nothing was downloaded.")
    if status == 403 and "licen" in text.lower():
        return LicenceNotAccepted(
            f"The CDS says this dataset's licence is not accepted (403). Accept the terms at the bottom of the "
            f"Download form on {DATASET_PAGE}, then run again. Nothing was downloaded.")
    return None


def _retold(e: BaseException) -> CdsRequestFailed:
    """An unmapped error as its type, its HTTP status and the server's title and detail, never its own text.

    datastores builds a 4xx message from the response JSON's title, traceback and detail
    (ecmwf/datastores/processing.py, error_json_to_message, 0.5.3); the traceback is left out.
    An error without a response keeps only a leading '<code> ... Error' status.
    """
    resp = getattr(e, "response", None)
    status = getattr(resp, "status_code", None)
    said: list[str] = []
    if isinstance(status, int):
        try:
            body = resp.json()
        except Exception:
            body = None
        if isinstance(body, dict):
            said = [body[k][:300] for k in ("title", "detail") if isinstance(body.get(k), str)]
    else:
        m = re.match(r"(\d{3}) (?:Client|Server) Error", str(e))
        status = int(m.group(1)) if m else None
    head = type(e).__name__ + (f", HTTP {status}" if status else "")
    tail = ": " + " / ".join(said) if said else " (its text is withheld: it can hold the key)"
    return CdsRequestFailed(f"The CDS request failed ({head}){tail}. Nothing was cached.")


def _rewarn(caught) -> None:
    """The client's warnings, by category only: datastores warns with an error's text while it is built."""
    for w in caught or ():
        warnings.warn(f"the CDS client raised a {w.category.__name__}; its text is withheld (it can hold the key)",
                      UserWarning, stacklevel=3)


def _cds_client():
    import cdsapi  # lazy: the lab runs without it; importing it reads no file and calls no host
    # Building the client already calls the CDS (a catalogue GET with the token) [inferred from source].
    return cdsapi.Client(quiet=True, progress=False, retry_max=RETRY_MAX)


def _version(dist: str) -> str | None:
    from importlib.metadata import PackageNotFoundError, version
    try:
        return version(dist)
    except PackageNotFoundError:
        return None


def _csv_bytes(part: Path, limit: float) -> tuple[bytes, str | None]:
    """The CSV inside the payload. It may arrive zipped [3P-CSV]; anything but one CSV member is refused,
    and so is a member that unpacks to more than `limit` bytes (checked before it is read)."""
    if not zipfile.is_zipfile(part):
        return part.read_bytes(), None
    with zipfile.ZipFile(part) as z:
        members = [n for n in z.namelist() if not n.endswith("/")]
        if len(members) != 1 or not members[0].lower().endswith(".csv"):
            raise UnexpectedPayload(f"zip holds {members}, not one CSV; kept at {part} for a look")
        size = z.getinfo(members[0]).file_size
        if size > limit:
            raise NotApproved(f"the zip's CSV unpacks to {size:,} bytes, over the approved {limit:,.0f}; nothing "
                              f"was cached, and the payload is kept at {part} for a look")
        return z.read(members[0]), members[0]


def _write_atomic(path: Path, data: bytes) -> None:
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_bytes(data)
    os.replace(tmp, path)


def fetch(req: PointRequest, *, approved_bytes: float, client_factory: Callable | None = None,
          root: Path | None = None, retrieved_at: datetime | None = None) -> Path:
    """The cached CSV for `req`, downloading it only when the estimate is within `approved_bytes`.

    `approved_bytes` must be a positive, finite number: nan and inf would let any size through.
    The estimate is checked before the request and the payload's real size after it; a payload
    over the approval is not cached, and its .part file is kept for a look.
    A file is a cache hit when its sidecar's sha256 matches it. A sidecar that disagrees is
    refused, never overwritten: raw data is not edited. `client_factory` replaces the cdsapi
    client (tests); without it cdsapi is imported here and built quietly.
    """
    root = _root(root)
    if not (math.isfinite(approved_bytes) and approved_bytes > 0):
        raise NotApproved(f"approved bytes {approved_bytes!r} is not a positive, finite number; nothing was "
                          "requested")
    est = estimate(req)
    if est.bytes > approved_bytes:
        raise NotApproved(f"estimated {est.bytes:,} bytes ({est.rows:,} rows) is over the approved "
                          f"{approved_bytes:,.0f}; nothing was requested")
    path = cache_path(req, root)
    side = path.with_suffix(".json")
    if path.exists() and side.exists():
        meta = json.loads(side.read_text())
        if meta.get("sha256") == sha256_of(path) and meta.get("request_dict") == req.request_dict():
            return path
        raise ValueError(f"{path.name}: the file or its request no longer matches its sidecar; delete both "
                         "to fetch again")
    if retrieved_at is not None and retrieved_at.tzinfo is None:
        raise ValueError("retrieved_at must be timezone-aware")
    root.mkdir(parents=True, exist_ok=True)
    part = path.with_suffix(".part")
    caught = None
    try:
        with warnings.catch_warnings(record=True) as caught:
            warnings.simplefilter("always")
            client = (client_factory or _cds_client)()
            client.retrieve(DATASET, req.request_dict(), str(part))
    except Exception as e:
        part.unlink(missing_ok=True)
        mapped = _access_error(e) or _retold(e)
        raise mapped from None
    finally:
        _rewarn(caught)
    if not part.exists():
        raise UnexpectedPayload(f"retrieve returned without writing {part.name}")
    payload_sha = sha256_of(part)
    payload_bytes = part.stat().st_size
    if payload_bytes > approved_bytes:
        raise NotApproved(f"the CDS sent {payload_bytes:,} bytes, over the approved {approved_bytes:,.0f}; nothing "
                          f"was cached, and the payload is kept at {part} for a look")
    body, member = _csv_bytes(part, approved_bytes)
    _write_atomic(path, body)
    path.chmod(0o444)  # raw data is read-only
    part.unlink()
    when = (retrieved_at or datetime.now(timezone.utc)).astimezone(timezone.utc)
    lat, lon = req.snapped_point()
    meta = {
        "dataset": DATASET, "doi": DOI, "licence": LICENCE, "citation": CITATION,
        "attribution": ATTRIBUTION.format(year=when.year),
        "request_dict": req.request_dict(), "cache_key": req.cache_key(),
        "requested_point": {"latitude": req.lat, "longitude": req.lon},
        "snapped_point": {"latitude": lat, "longitude": lon},
        "sha256": sha256_of(path), "bytes": path.stat().st_size,
        "payload": {"kind": "zip" if member else "csv", "member": member, "sha256": payload_sha,
                    "bytes": payload_bytes},
        "estimate": est._asdict(),
        "retrieved_at_utc": when.isoformat(),
        "client_versions": {d: _version(d) for d in ("cdsapi", "ecmwf-datastores-client")},
        "note": NOTE,
    }
    _write_atomic(side, (json.dumps(meta, indent=2) + "\n").encode())
    return path


# --- reading ---------------------------------------------------------------------------------

TIME_COLUMNS = ("valid_time", "time", "date")
COORD_COLUMNS = ("latitude", "longitude")
K_OFFSET = 273.15
M_TO_MM = 1000.0
# Units are not in the CSV. The PUG gives K and m; values outside these bounds mean another unit.
K_MIN, K_MAX = 170.0, 340.0  # Celsius and Fahrenheit air temperatures all fall below 170
TP_MAX_M = 0.5               # metres in one hour; mm data exceeds it at its first wet hour over 0.5 mm
VALUES = {"t2m": ("t2m_c", "K"), "d2m": ("d2m_c", "K"), "tp": ("tp_mm", "m")}


def _numbers(d: pd.DataFrame, col: str, path: Path) -> pd.Series:
    try:
        return pd.to_numeric(d[col], errors="raise").astype(float)
    except (ValueError, TypeError) as e:
        raise ValueError(f"{path.name}: column {col} holds text that is not a number ({e})") from None


def load_hourly(path: Path, point: tuple[float, float] | None = None) -> pd.DataFrame:
    """Hourly frame indexed by UTC valid time: t2m_c and d2m_c in degrees C, tp_mm in mm.

    Strict on purpose: an unknown column, a second time column, a duplicate or off-the-hour
    time, coordinates that are blank, move or differ from `point` (lat, lon), or values outside the
    stated unit all raise. A blank cell stays NaN, and the features count it as missing.
    """
    path = Path(path)
    d = pd.read_csv(path, dtype=str, keep_default_na=False, na_values=[""])
    cols = list(d.columns)
    tcols = [c for c in cols if c in TIME_COLUMNS]
    if len(tcols) != 1:
        raise ValueError(f"{path.name}: need exactly one time column from {TIME_COLUMNS}, found {tcols}")
    unexpected = [c for c in cols if c not in TIME_COLUMNS + COORD_COLUMNS and c not in VALUES]
    if unexpected or not any(c in VALUES for c in cols):
        raise ValueError(f"{path.name}: unexpected columns {unexpected} (have {cols}); the CSV layout is "
                         "unverified, so loading refuses rather than guesses")
    coords = [c for c in COORD_COLUMNS if c in cols]
    if coords:
        if len(coords) != 2:
            raise ValueError(f"{path.name}: has {coords} but not both coordinates")
        got = tuple(_numbers(d, c, path) for c in COORD_COLUMNS)
        if any(s.isna().any() for s in got):  # NaN would pass both checks below
            raise ValueError(f"{path.name}: blank coordinates, so the CSV does not say which grid node it holds")
        if any(s.nunique(dropna=False) != 1 for s in got):
            raise ValueError(f"{path.name}: coordinates change within one point series")
        if point is not None and any(abs(s.iloc[0] - p) > 1e-6 for s, p in zip(got, point)):
            raise ValueError(f"{path.name}: served at ({got[0].iloc[0]}, {got[1].iloc[0]}), not the "
                             f"snapped {point}")
    times = pd.to_datetime(d[tcols[0]], utc=True, format="ISO8601")  # UTC [CKB]; an offset is honoured
    if times.isna().any():
        raise ValueError(f"{path.name}: {int(times.isna().sum())} blank valid times")
    if (times != times.dt.floor("h")).any():
        raise ValueError(f"{path.name}: a valid time is not on the hour")
    if times.duplicated().any():
        raise ValueError(f"{path.name}: {int(times.duplicated().sum())} duplicate valid times")
    out = pd.DataFrame(index=pd.DatetimeIndex(times, name="valid_time"))
    for col, (name, unit) in VALUES.items():
        if col not in cols:
            continue
        v = _numbers(d, col, path).to_numpy()
        ok = pd.Series(v).dropna()
        if unit == "K":
            if not ok.between(K_MIN, K_MAX).all():
                raise ValueError(f"{path.name}: {col} spans {ok.min()}..{ok.max()}, not kelvin")
            out[name] = v - K_OFFSET
        else:
            if not ok.between(0.0, TP_MAX_M).all():
                raise ValueError(f"{path.name}: {col} spans {ok.min()}..{ok.max()}, not metres of "
                                 "accumulation (negative or too large)")
            out[name] = v * M_TO_MM
    return out.sort_index()


# --- vintage-window features (VALUE-PROGRAM.md P0-1) ------------------------------------------

HOUR = pd.Timedelta(hours=1)
DAY = timedelta(days=1)


class MissingHours(ValueError):
    pass


def _midnight(d: date) -> pd.Timestamp:
    return pd.Timestamp(d.year, d.month, d.day, tz="UTC")


def _window(frame: pd.DataFrame, col: str, first: pd.Timestamp, last: pd.Timestamp) -> pd.Series:
    """Every hour from first to last inclusive, or MissingHours with the count: no partial window."""
    if col not in frame.columns:
        raise MissingHours(f"frame has no {col} column")
    want = pd.date_range(first, last, freq="h")
    s = frame[col].reindex(want)
    missing = int(s.isna().sum())
    if missing:
        raise MissingHours(f"{col} {first:%Y-%m-%d %H:%M}..{last:%Y-%m-%d %H:%M} UTC: {missing} of "
                           f"{len(want)} hours missing")
    return s


def _mean_of_daily_means(frame: pd.DataFrame, col: str, d0: date, d1: date) -> float:
    """A day's mean is its 24 values 00..23 UTC; the result is the mean over days d0..d1."""
    s = _window(frame, col, _midnight(d0), _midnight(d1) + 23 * HOUR)
    return float(s.groupby(s.index.date).mean().mean())


def _precip_total(frame: pd.DataFrame, d0: date, d1: date) -> float:
    """tp at t covers (t-1h, t] [CKB], so days d0..d1 are d0 01:00 through (d1+1) 00:00 inclusive."""
    first = _midnight(d0) + HOUR
    last = _midnight(d1 + DAY)
    return float(_window(frame, "tp_mm", first, last).sum())


def degrees(frame: pd.DataFrame, year: int) -> float:
    """DEGREES: mean daily mean 2 m temperature (degrees C), Apr 1..Sep 30 of the vintage."""
    return _mean_of_daily_means(frame, "t2m_c", date(year, 4, 1), date(year, 9, 30))


def hrain(frame: pd.DataFrame, year: int) -> float:
    """HRAIN: total precipitation (mm), Aug 1..Sep 30 of the vintage."""
    return _precip_total(frame, date(year, 8, 1), date(year, 9, 30))


def wrain(frame: pd.DataFrame, year: int) -> float:
    """WRAIN: total precipitation (mm), Oct 1 of the year before the vintage..Mar 31 of the vintage."""
    return _precip_total(frame, date(year - 1, 10, 1), date(year, 3, 31))


FEATURES = {"degrees": (degrees, "2m_temperature"), "hrain": (hrain, "total_precipitation"),
            "wrain": (wrain, "total_precipitation")}


def complete_vintages(req: PointRequest) -> dict:
    """Per feature, [first, last] vintage whose whole window `req` holds, or None.

    Found by running the feature itself on a zero series with every hour the request asks for
    (start 00:00 to end 23:00 UTC, as `estimate` assumes), so it cannot drift from the windows.
    tp's window ends at 00:00 the day after its last day: HRAIN of vintage Y needs end >= Y-10-01.
    """
    hours = pd.date_range(_midnight(req.start), _midnight(req.end) + 23 * HOUR, freq="h")
    frame = pd.DataFrame({"t2m_c": 0.0, "tp_mm": 0.0}, index=hours)
    out = {}
    for name, (feature, variable) in FEATURES.items():
        years = []
        if variable in req.variables:
            for y in range(req.start.year, req.end.year + 1):
                try:
                    feature(frame, y)
                except MissingHours:
                    continue
                years.append(y)
        out[name] = [years[0], years[-1]] if years else None
    return out


def plan(req: PointRequest, root: Path | None = None) -> dict:
    """What `fetch` would ask for, with no network call."""
    est = estimate(req)
    path = cache_path(req, root)
    try:
        shown = str(path.relative_to(LAB_ROOT))
    except ValueError:
        shown = str(path)
    lat, lon = req.snapped_point()
    return {"dataset": DATASET, "request": req.request_dict(),
            "requested_point": {"latitude": req.lat, "longitude": req.lon},
            "snapped_point": {"latitude": lat, "longitude": lon},
            "is_p0_1_cell": (lat, lon) == P0_1_CELL,
            "complete_vintages": complete_vintages(req),
            "rows": est.rows, "hours": est.hours, "estimated_bytes": est.bytes,
            "cache_path": shown, "cached": path.exists(),
            "note": ("No network call was made. The bytes are an estimate. The date shape [start, end] is "
                     "untested: compare 'request' with the API request the dataset's Download form shows. "
                     "tp at valid time t is the hour ending at t, so a rain window needs the day after its "
                     "last day: HRAIN of vintage Y needs an end on or after Y-10-01, WRAIN one on or after "
                     "Y-04-01. 'complete_vintages' lists what this request can give.")}


__all__ = ["DATASET", "DOI", "LICENCE", "GRID", "VARIABLES", "SHORT", "P0_1_POINT", "P0_1_CELL", "PointRequest",
           "Estimate", "estimate", "cache_path", "fetch", "plan", "complete_vintages", "load_hourly", "degrees",
           "hrain", "wrain", "NotApproved", "UnexpectedPayload", "CdsAccessError", "CredentialsMissing",
           "AuthFailed", "LicenceNotAccepted", "CdsRequestFailed", "MissingHours"]
