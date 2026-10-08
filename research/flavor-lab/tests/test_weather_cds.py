"""ERA5 via the CDS: the request, the size gate, the cache, the strict CSV reader and the three windows.

Fully offline. Every series here is SYNTHETIC: made-up values written in the researched
CSV layout (valid_time, t2m in K, tp in m), never ERA5 data. No test builds a real
cdsapi client: the fakes stand in for it, and the default path is tested against a
fake module put in sys.modules.
"""

import hashlib
import importlib.util
import io
import json
import math
import os
import random
import subprocess
import sys
import time
import traceback
import types
import warnings
import zipfile
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

import pandas as pd
import pytest

from flavorlab import weather_cds as wc
from flavorlab.__main__ import main
from flavorlab.provenance import LAB_ROOT, sha256_of

T, D, P = "2m_temperature", "2m_dewpoint_temperature", "total_precipitation"
BDX = dict(lat=44.84, lon=-0.58)  # Bordeaux city: snaps to (44.75, -0.5), NOT P0-1's cell (wc.P0_1_CELL)
TOKEN = "tok-SECRET-0000"         # planted in fake error text; must never come back out


def _req(start=date(2001, 1, 1), end=date(2001, 12, 31), variables=(T, P), **pt):
    return wc.PointRequest(start=start, end=end, variables=variables, **(pt or BDX))


@pytest.fixture
def raw(tmp_path, monkeypatch):
    d = tmp_path / "era5_cds"
    monkeypatch.setattr(wc, "RAW_DIR", d)
    return d


def synthetic_csv(first, last, t_k=288.15, tp_m=0.0005, coords=None, time_col="valid_time", suffix=""):
    """SYNTHETIC: a constant made-up series in the researched layout. Not ERA5 data."""
    idx = pd.date_range(first, last, freq="h")
    head = [time_col] + (["latitude", "longitude"] if coords else []) + ["t2m", "tp"]
    lines = [",".join(head)]
    for t in idx:
        row = [t.strftime("%Y-%m-%d %H:%M:%S") + suffix] + ([str(c) for c in coords] if coords else [])
        lines.append(",".join(row + [repr(t_k), repr(tp_m)]))
    return ("\n".join(lines) + "\n").encode()


class FakeClient:
    """Stands in for cdsapi's client: writes `payload` (or raises `error`) at the target path."""

    def __init__(self, payload=b"", error=None):
        self.payload, self.error, self.calls = payload, error, []

    def retrieve(self, name, request, target):
        self.calls.append((name, request, target))
        if self.error is not None:
            Path(target).write_bytes(b"half")  # a part file left behind must be cleaned up
            raise self.error
        Path(target).write_bytes(self.payload)
        return target


class SilentClient:
    """A retrieve that returns without writing its target."""

    def retrieve(self, name, request, target):
        return target


def _no_client():
    pytest.fail("a client was built")


def _zip(members: dict) -> bytes:
    """A zip of {name: bytes}; a name ending in '/' is a folder entry."""
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        for name, data in members.items():
            z.writestr(zipfile.ZipInfo(name) if name.endswith("/") else name, data)
    return buf.getvalue()


# --- the request ------------------------------------------------------------------------

@pytest.mark.parametrize("kw,match", [
    (dict(lat=90.1, lon=0.0), "outside"), (dict(lat=0.0, lon=-180.1), "outside"),
    (dict(lat=float("nan"), lon=0.0), "finite"), (dict(lat=True, lon=0.0), "finite"),
    (dict(lat="44.8", lon=0.0), "finite"),
    (dict(lat=45.125, lon=0.0), "between two"), (dict(lat=0.0, lon=-0.375), "between two"),
    (dict(lat=0.0, lon=179.9), "antimeridian"), (dict(lat=0.0, lon=-179.9), "antimeridian")])
def test_point_validation(kw, match):
    with pytest.raises(ValueError, match=match):
        wc.PointRequest(start=date(2001, 1, 1), end=date(2001, 1, 2), **kw)


def test_p0_1_point_snaps_to_its_pre_registered_cell(raw):
    # VALUE-PROGRAM.md P0-1: "the ERA5 cell nearest 44.83N 0.69W, that is 44.75N 0.75W"
    assert wc.P0_1_POINT == (44.83, -0.69) and wc.P0_1_CELL == (44.75, -0.75)
    r = wc.PointRequest(*wc.P0_1_POINT, start=date(1951, 10, 1), end=date(1980, 10, 1))
    assert r.snapped_point() == wc.P0_1_CELL
    assert wc.plan(r)["is_p0_1_cell"] is True
    assert wc.plan(_req())["is_p0_1_cell"] is False  # Bordeaux city is one column east


def test_date_validation():
    with pytest.raises(ValueError, match="after end"):
        _req(start=date(2001, 1, 2), end=date(2001, 1, 1))
    with pytest.raises(ValueError, match="before ERA5's first day"):
        _req(start=date(1939, 12, 31))
    assert _req(start=date(1940, 1, 1), end=date(1940, 1, 1)).start == date(1940, 1, 1)
    with pytest.raises(TypeError, match="datetime.date"):
        _req(start=datetime(2001, 1, 1))
    with pytest.raises(ValueError, match="within 7 days of today"):
        _req(end=datetime.now(timezone.utc).date() - timedelta(days=6))
    assert _req(end=datetime.now(timezone.utc).date() - timedelta(days=7))


@pytest.mark.parametrize("zone", ["Pacific/Kiritimati", "Etc/GMT+12"])  # UTC+14 and UTC-12
def test_the_latency_check_uses_the_utc_date(zone):
    # At any UTC hour one of the two zones holds another calendar date, so a local date is caught.
    old = os.environ.get("TZ")
    os.environ["TZ"] = zone
    time.tzset()
    try:
        lo = datetime.now(timezone.utc).date()
        got = wc._utc_today()
        hi = datetime.now(timezone.utc).date()
    finally:
        if old is None:
            os.environ.pop("TZ", None)
        else:
            os.environ["TZ"] = old
        time.tzset()
    assert got in (lo, hi)


@pytest.mark.parametrize("variables", [(), ("t2m",), ("2t",), (T, T)])
def test_variable_validation(variables):
    with pytest.raises(ValueError, match="need one or more distinct names"):
        _req(variables=variables)


def test_one_variable_string_is_refused_as_a_string():
    with pytest.raises(TypeError, match="not one string"):
        _req(variables="2m_temperature")


def test_variables_are_the_exact_cds_names_in_one_order():
    assert wc.VARIABLES == (T, D, P)
    assert _req(variables=(P, T)).variables == (T, P)
    assert _req(variables=[P, D, T]).variables == (T, D, P)


def test_request_dict_is_the_researched_shape():
    assert _req().request_dict() == {
        "variable": ["2m_temperature", "total_precipitation"],
        "location": {"longitude": -0.5, "latitude": 44.75},
        "date": ["2001-01-01", "2001-12-31"],
        "data_format": "csv"}
    assert wc.DATASET == "reanalysis-era5-single-levels-timeseries" and wc.DOI == "10.24381/1cf1ad76"
    assert wc.LICENCE == "CC-BY-4.0" and wc.GRID == 0.25


@pytest.mark.parametrize("x,snapped", [
    (45.2, 45.25), (4.35, 4.25), (-33.9, -34.0), (-0.1, 0.0), (-0.2, -0.25), (0.124, 0.0), (0.126, 0.25),
    (90, 90.0), (-90, -90.0), (179.8, 179.75), (12.0, 12.0), (-12.374, -12.25), (-12.376, -12.5),
    (45.1251, 45.25), (45.1249, 45.0)])  # 0.0004 grid units off a midpoint: still a nearest node
def test_snapping_to_the_nearest_quarter_degree(x, snapped):
    if abs(x) <= 90:
        assert wc.PointRequest(lat=x, lon=0.0, start=date(2001, 1, 1), end=date(2001, 1, 1)).snapped_point()[0] == snapped
    if abs(x) < 179.875:
        assert wc.PointRequest(lat=0.0, lon=x, start=date(2001, 1, 1), end=date(2001, 1, 1)).snapped_point()[1] == snapped


def test_snapping_picks_the_nearest_node_everywhere():
    rnd = random.Random(20261003)
    for _ in range(2000):
        x = rnd.uniform(-89.99, 89.99)
        if wc._on_midpoint(x):
            continue
        s = wc.PointRequest(lat=x, lon=x, start=date(2001, 1, 1), end=date(2001, 1, 1)).snapped_point()[0]
        assert s % 0.25 == 0
        assert abs(x - s) < 0.125 + 1e-12, (x, s)


GOLDEN_KEY = "b2eefc769a4e4210b0e3bc195796f961b68620fea7d4cefdbd56b7c94f589c83"  # pinned 2026-10-03


def test_cache_key_is_stable_and_canonical():
    r = _req()
    canon = json.dumps({"dataset": wc.DATASET, "request": r.request_dict()}, sort_keys=True, separators=(",", ":"))
    assert r.cache_key() == hashlib.sha256(canon.encode()).hexdigest() == GOLDEN_KEY


def test_cache_key_moves_with_the_request_only():
    base = _req().cache_key()
    assert _req(variables=(P, T)).cache_key() == base                 # order is canonical
    assert _req(lat=44.8, lon=-0.6).cache_key() == base                # same grid node
    for other in (_req(lat=45.0, lon=-0.58), _req(lat=44.84, lon=-0.3), _req(end=date(2001, 12, 30)),
                  _req(start=date(2001, 1, 2)), _req(variables=(T,)), _req(variables=(T, D, P))):
        assert other.cache_key() != base


def test_estimate():
    e = wc.estimate(_req())
    assert e == (8760, 64 + 8760 * (40 + 2 * 20), 8760)
    assert (e.rows, e.bytes, e.hours) == (8760, 700864, 8760)
    assert wc.estimate(_req(variables=(T, D, P))).bytes == 64 + 8760 * 100
    assert wc.estimate(_req(start=date(2000, 2, 28), end=date(2000, 3, 1))).hours == 72  # leap day counted


def _vintages(start, end, variables=(T, P)):
    return wc.complete_vintages(wc.PointRequest(*wc.P0_1_POINT, start=start, end=end, variables=variables))


def test_complete_vintages_follow_the_windows_and_the_hour_ending_rain():
    # tp at t is the hour ending at t: a request ending Sep 30 holds that year's DEGREES but not its HRAIN.
    assert _vintages(date(1950, 10, 1), date(2025, 9, 30)) == {
        "degrees": [1951, 2025], "hrain": [1951, 2024], "wrain": [1951, 2025]}
    assert _vintages(date(1950, 10, 1), date(1980, 10, 1)) == {
        "degrees": [1951, 1980], "hrain": [1951, 1980], "wrain": [1951, 1980]}
    assert _vintages(date(2000, 10, 1), date(2001, 3, 31))["wrain"] is None
    assert _vintages(date(2000, 10, 2), date(2001, 4, 1))["wrain"] is None       # misses Oct 1 01:00
    assert _vintages(date(2000, 10, 1), date(2001, 4, 1))["wrain"] == [2001, 2001]
    assert _vintages(date(2001, 4, 2), date(2001, 10, 1))["degrees"] is None
    assert _vintages(date(2001, 1, 1), date(2001, 12, 31), (T,)) == {"degrees": [2001, 2001], "hrain": None,
                                                                     "wrain": None}
    assert _vintages(date(2001, 1, 1), date(2001, 12, 31), (P,)) == {"degrees": None, "hrain": [2001, 2001],
                                                                     "wrain": None}


def test_plan_says_which_vintages_the_request_can_give(raw):
    r = wc.PointRequest(*wc.P0_1_POINT, start=date(2024, 9, 1), end=date(2025, 9, 30))
    p = wc.plan(r)
    # The audit's TW-2 request: it ends on Sep 30, so it gives no HRAIN at all (and 2024's lacks August).
    assert p["complete_vintages"] == wc.complete_vintages(r) == {"degrees": [2025, 2025], "hrain": None,
                                                                 "wrain": [2025, 2025]}
    assert "needs an end on or after Y-10-01" in p["note"]


# --- fetch: the gate, the cache, the sidecar -------------------------------------------

WHEN = datetime(2026, 10, 3, 12, 0, tzinfo=timezone.utc)


def test_fetch_refuses_over_the_approved_bytes_before_any_client(raw):
    r = _req()
    with pytest.raises(wc.NotApproved, match="nothing was requested"):
        wc.fetch(r, approved_bytes=wc.estimate(r).bytes - 1, client_factory=_no_client)
    assert not raw.exists()


@pytest.mark.parametrize("approved", [float("nan"), float("inf"), float("-inf"), 0, 0.0, -1])
def test_fetch_refuses_an_approval_that_is_not_a_positive_finite_number(raw, approved):
    # `est.bytes > nan` is False, so a NaN approval used to let any size through.
    with pytest.raises(wc.NotApproved, match="not a positive, finite number"):
        wc.fetch(_req(), approved_bytes=approved, client_factory=_no_client)
    assert not raw.exists()


def test_a_payload_over_the_approval_is_refused_and_kept_uncached(raw):
    r = _req(start=date(2001, 1, 1), end=date(2001, 1, 1), variables=(T,))
    est = wc.estimate(r).bytes
    with pytest.raises(wc.NotApproved, match="sent 1,200,015 bytes"):
        wc.fetch(r, approved_bytes=est, client_factory=lambda: FakeClient(b"x" * 1_200_015))
    assert not wc.cache_path(r).exists() and not wc.cache_path(r).with_suffix(".json").exists()
    assert wc.cache_path(r).with_suffix(".part").stat().st_size == 1_200_015  # kept for a look


def test_a_zip_whose_csv_unpacks_over_the_approval_is_refused(raw):
    r = _req(start=date(2001, 1, 1), end=date(2001, 1, 1), variables=(T,))
    body = b"valid_time,t2m\n" + b"2001-01-01 00:00:00,280.0\n" * 20000
    payload = _zip({"timeseries-sfc.csv": body})
    approved = max(wc.estimate(r).bytes, len(payload))
    assert len(body) > approved                                  # only the unpacked size is over
    with pytest.raises(wc.NotApproved, match="unpacks to"):
        wc.fetch(r, approved_bytes=approved, client_factory=lambda: FakeClient(payload))
    assert not wc.cache_path(r).exists() and wc.cache_path(r).with_suffix(".part").exists()


def test_fetch_writes_the_file_and_its_sidecar(raw, monkeypatch):
    monkeypatch.setattr(wc, "_version", lambda d: {"cdsapi": "0.7.7", "ecmwf-datastores-client": "0.5.3"}[d])
    r = _req(start=date(2001, 1, 1), end=date(2001, 1, 2))
    body = synthetic_csv("2001-01-01 00:00", "2001-01-02 23:00", coords=(44.75, -0.5))
    fake = FakeClient(body)
    path = wc.fetch(r, approved_bytes=wc.estimate(r).bytes, client_factory=lambda: fake, retrieved_at=WHEN)
    assert path == wc.cache_path(r) == raw.resolve() / f"{r.cache_key()}.csv"
    assert path.read_bytes() == body and not (path.stat().st_mode & 0o222)        # read-only
    assert fake.calls == [(wc.DATASET, r.request_dict(), str(path.with_suffix(".part")))]
    assert not path.with_suffix(".part").exists()
    meta = json.loads(path.with_suffix(".json").read_text())
    assert meta["sha256"] == sha256_of(path) == hashlib.sha256(body).hexdigest()
    assert meta["bytes"] == len(body)
    assert {k: meta[k] for k in ("dataset", "doi", "licence", "note")} == {
        "dataset": "reanalysis-era5-single-levels-timeseries", "doi": "10.24381/1cf1ad76", "licence": "CC-BY-4.0",
        "note": "ERA5 reanalysis via Copernicus CDS; cite Copernicus"}
    assert meta["request_dict"] == r.request_dict() and meta["cache_key"] == r.cache_key()
    assert meta["snapped_point"] == {"latitude": 44.75, "longitude": -0.5}
    assert meta["requested_point"] == {"latitude": 44.84, "longitude": -0.58}
    assert meta["retrieved_at_utc"] == "2026-10-03T12:00:00+00:00"
    assert meta["client_versions"] == {"cdsapi": "0.7.7", "ecmwf-datastores-client": "0.5.3"}
    assert meta["payload"] == {"kind": "csv", "member": None, "sha256": meta["sha256"], "bytes": len(body)}
    assert "Copernicus Climate Change Service information 2026" in meta["attribution"]


def test_fetch_at_exactly_the_approved_bytes_goes_ahead(raw):
    r = _req(start=date(2001, 1, 1), end=date(2001, 1, 1))
    assert wc.fetch(r, approved_bytes=wc.estimate(r).bytes, client_factory=lambda: FakeClient(b"x\n")).exists()


def test_a_cache_hit_builds_no_client(raw):
    r = _req(start=date(2001, 1, 1), end=date(2001, 1, 1))
    assert wc.plan(r)["cached"] is False
    first = wc.fetch(r, approved_bytes=1e9, client_factory=lambda: FakeClient(b"valid_time,t2m\n"))
    assert wc.fetch(r, approved_bytes=1e9, client_factory=_no_client) == first
    assert wc.plan(r)["cached"] is True


def test_a_naive_retrieved_at_is_refused(raw):
    r = _req(start=date(2001, 1, 1), end=date(2001, 1, 1))
    with pytest.raises(ValueError, match="timezone-aware"):
        wc.fetch(r, approved_bytes=1e9, client_factory=_no_client, retrieved_at=datetime(2026, 10, 3, 12, 0))


def test_the_sidecar_records_utc_and_the_retrieval_year(raw):
    # 01:00 at +03:00 on Jan 1 2026 is Dec 31 2025 in UTC: the attribution year is the retrieval's, not today's.
    r = _req(start=date(2001, 1, 1), end=date(2001, 1, 1))
    p = wc.fetch(r, approved_bytes=1e9, client_factory=lambda: FakeClient(b"x\n"),
                 retrieved_at=datetime(2026, 1, 1, 1, 0, tzinfo=timezone(timedelta(hours=3))))
    meta = json.loads(p.with_suffix(".json").read_text())
    assert meta["retrieved_at_utc"] == "2025-12-31T22:00:00+00:00"
    assert "Copernicus Climate Change Service information 2025." in meta["attribution"]


def test_a_retrieve_that_writes_nothing_is_an_unexpected_payload(raw):
    r = _req(start=date(2001, 1, 1), end=date(2001, 1, 1))
    with pytest.raises(wc.UnexpectedPayload, match="without writing"):
        wc.fetch(r, approved_bytes=1e9, client_factory=SilentClient)
    assert not wc.cache_path(r).exists()


def test_client_versions_come_from_installed_metadata():
    assert wc._version("pytest") == pytest.__version__
    assert wc._version("no-such-dist-xyz") is None


def test_a_changed_cached_file_is_refused_not_refetched(raw):
    r = _req(start=date(2001, 1, 1), end=date(2001, 1, 1))
    p = wc.fetch(r, approved_bytes=1e9, client_factory=lambda: FakeClient(b"valid_time,t2m\n"))
    p.chmod(0o644)
    p.write_bytes(b"valid_time,t2m\nedited\n")
    with pytest.raises(ValueError, match="no longer matches its sidecar"):
        wc.fetch(r, approved_bytes=1e9, client_factory=_no_client)


def test_an_edited_sidecar_request_is_refused_not_refetched(raw):
    r = _req(start=date(2001, 1, 1), end=date(2001, 1, 1))
    p = wc.fetch(r, approved_bytes=1e9, client_factory=lambda: FakeClient(b"valid_time,t2m\n"))
    side = p.with_suffix(".json")
    meta = json.loads(side.read_text())
    meta["request_dict"]["date"] = ["1999-01-01", "1999-01-01"]
    side.write_text(json.dumps(meta))
    with pytest.raises(ValueError, match="no longer matches its sidecar"):
        wc.fetch(r, approved_bytes=1e9, client_factory=_no_client)


def test_a_file_without_its_sidecar_is_fetched_again(raw):
    r = _req(start=date(2001, 1, 1), end=date(2001, 1, 1))
    p = wc.fetch(r, approved_bytes=1e9, client_factory=lambda: FakeClient(b"old\n"))
    p.with_suffix(".json").unlink()
    assert wc.fetch(r, approved_bytes=1e9, client_factory=lambda: FakeClient(b"new\n")).read_bytes() == b"new\n"


def test_a_zipped_payload_is_unpacked_and_both_hashes_kept(raw):
    r = _req(start=date(2001, 1, 1), end=date(2001, 1, 1))
    body = synthetic_csv("2001-01-01 00:00", "2001-01-01 23:00")
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("timeseries-sfc.csv", body)
    p = wc.fetch(r, approved_bytes=1e9, client_factory=lambda: FakeClient(buf.getvalue()))
    meta = json.loads(p.with_suffix(".json").read_text())
    assert p.read_bytes() == body
    assert meta["sha256"] == sha256_of(p) == hashlib.sha256(body).hexdigest()
    assert meta["payload"] == {"kind": "zip", "member": "timeseries-sfc.csv",
                               "sha256": hashlib.sha256(buf.getvalue()).hexdigest(), "bytes": len(buf.getvalue())}
    assert meta["bytes"] == len(body) != meta["payload"]["bytes"]  # the CSV's size, not the zip's
    assert len(wc.load_hourly(p)) == 24


@pytest.mark.parametrize("members", [{"a-sfc.csv": b"x\n", "b-wav.csv": b"y\n"}, {"timeseries-sfc.nc": b"CDF\x01"}])
def test_a_zip_of_anything_but_one_csv_is_refused(raw, members):
    r = _req(start=date(2001, 1, 1), end=date(2001, 1, 1))
    with pytest.raises(wc.UnexpectedPayload, match="not one CSV"):
        wc.fetch(r, approved_bytes=1e9, client_factory=lambda: FakeClient(_zip(members)))
    assert not wc.cache_path(r).exists()


def test_a_folder_entry_beside_one_csv_is_skipped(raw):
    r = _req(start=date(2001, 1, 1), end=date(2001, 1, 1))
    p = wc.fetch(r, approved_bytes=1e9, client_factory=lambda: FakeClient(_zip({"tmp/": b"", "tmp/a.csv": b"x\n"})))
    assert p.read_bytes() == b"x\n"
    assert json.loads(p.with_suffix(".json").read_text())["payload"]["member"] == "tmp/a.csv"


def test_fetch_writes_under_the_raw_dir_only(raw, tmp_path):
    r = _req(start=date(2001, 1, 1), end=date(2001, 1, 1))
    with pytest.raises(ValueError, match="written under"):
        wc.fetch(r, approved_bytes=1e9, client_factory=_no_client, root=tmp_path / "elsewhere")
    with pytest.raises(ValueError, match="written under"):
        wc.cache_path(r, raw / ".." / "x")
    assert wc.cache_path(r, raw / "sub").parent == (raw / "sub").resolve()
    assert wc.plan(r)["cache_path"].startswith(str(raw.resolve()))


def test_plan_shows_the_real_cache_path_relative_to_the_lab():
    r = _req()  # the real RAW_DIR: plan only reads whether the file exists, and writes nothing
    assert wc.plan(r)["cache_path"] == f"data/raw/era5_cds/{r.cache_key()}.csv"


def test_the_real_raw_dir_is_gitignored_data():
    assert wc.RAW_DIR == LAB_ROOT / "data" / "raw" / "era5_cds"
    assert "data/raw/" in (LAB_ROOT / ".gitignore").read_text().splitlines()


# --- errors the founder can act on ------------------------------------------------------

def _no_json():
    raise ValueError("no JSON body")


class FakeHTTPError(Exception):
    def __init__(self, msg, status=None, body=None):
        super().__init__(msg)
        if status is not None:
            self.response = types.SimpleNamespace(status_code=status, headers={"PRIVATE-TOKEN": TOKEN},
                                                  json=_no_json if body is None else (lambda: body))


LICENCE_403 = ("403 Client Error: Forbidden for url: https://cds.climate.copernicus.eu/api/retrieve/v1/processes/"
               "reanalysis-era5-single-levels-timeseries/execution\nrequired licences not accepted\nrequired "
               "licences not accepted; please accept the following licences to proceed: [{'id': 'cc-by'}] " + TOKEN)
AUTH_401 = ("401 Client Error: Unauthorized for url: https://cds.climate.copernicus.eu/api/retrieve/v1/processes/"
            "x/execution\nAuthentication failed\noperation not allowed " + TOKEN)


def _raised(raw, factory):
    r = _req(start=date(2001, 1, 1), end=date(2001, 1, 1))
    with pytest.raises(Exception) as ei:
        wc.fetch(r, approved_bytes=1e9, client_factory=factory)
    assert not wc.cache_path(r).exists() and not wc.cache_path(r).with_suffix(".part").exists()
    text = "".join(traceback.format_exception(ei.value))
    return ei.value, text


@pytest.mark.parametrize("err,cls,page", [
    (FakeHTTPError(LICENCE_403, 403), wc.LicenceNotAccepted, wc.DATASET_PAGE),
    (FakeHTTPError(LICENCE_403), wc.LicenceNotAccepted, wc.DATASET_PAGE),       # no response: read the status line
    (FakeHTTPError(AUTH_401, 401), wc.AuthFailed, wc.HOW_TO_API),
    (FakeHTTPError(AUTH_401), wc.AuthFailed, wc.HOW_TO_API),
    (FakeHTTPError("Unauthorized " + TOKEN, 401), wc.AuthFailed, wc.HOW_TO_API)])  # status from the response only
def test_licence_and_auth_errors_name_the_page_and_never_the_token(raw, err, cls, page):
    e, text = _raised(raw, lambda: FakeClient(error=err))
    assert type(e) is cls and page in str(e) and "Nothing was downloaded" in str(e)
    assert TOKEN not in text and e.__cause__ is None and e.__suppress_context__


def test_missing_credentials_at_construction(raw):
    def factory():
        raise Exception("Missing/incomplete configuration file: /Users/someone/.cdsapirc")
    e, text = _raised(raw, factory)
    assert type(e) is wc.CredentialsMissing and wc.HOW_TO_API in str(e)


# requests' InvalidHeader quotes the header value (requests/utils.py:1048-1051, 2.32.5); a CDSAPI_KEY with
# leading whitespace reaches it unstripped from the environment (cdsapi/api.py:52, 0.7.7).
INVALID_HEADER = ValueError("Invalid leading whitespace, reserved character(s), or return character(s) in header "
                            f"value: {' ' + TOKEN!r}")
SERVER_400 = {"title": "invalid request", "detail": "date out of range", "traceback": "Traceback ... " + TOKEN}


@pytest.mark.parametrize("err,said", [
    (RuntimeError("500 Server Error: x " + TOKEN), "(RuntimeError, HTTP 500) (its text is withheld"),
    (INVALID_HEADER, "(ValueError) (its text is withheld"),
    (FakeHTTPError("403 Client Error: other " + TOKEN, 403), "(FakeHTTPError, HTTP 403) (its text is withheld"),
    (FakeHTTPError("400 Client Error: " + TOKEN, 400, SERVER_400),
     "(FakeHTTPError, HTTP 400): invalid request / date out of range.")])
def test_other_errors_are_retold_without_their_text(raw, err, said):
    e, text = _raised(raw, lambda: FakeClient(error=err))
    assert type(e) is wc.CdsRequestFailed and said in str(e) and "Nothing was cached" in str(e)
    assert TOKEN not in text and e.__cause__ is None and e.__suppress_context__


def test_client_warnings_come_out_without_their_text(raw):
    # datastores warns with str(exc) while the client is built (ecmwf/datastores/client.py:86-88, 0.5.3).
    def factory():
        warnings.warn(str(INVALID_HEADER), UserWarning)
        return FakeClient(b"x\n")

    r = _req(start=date(2001, 1, 1), end=date(2001, 1, 1))
    with pytest.warns(UserWarning) as rec:
        wc.fetch(r, approved_bytes=1e9, client_factory=factory)
    said = [str(w.message) for w in rec]
    assert said and not any(TOKEN in s for s in said)
    assert "the CDS client raised a UserWarning; its text is withheld (it can hold the key)" in said


# --- cdsapi stays lazy ------------------------------------------------------------------

def test_importing_the_module_does_not_import_cdsapi():
    out = subprocess.run([sys.executable, "-c", "import sys, flavorlab.weather_cds; print('cdsapi' in sys.modules)"],
                         cwd=LAB_ROOT, capture_output=True, text=True, check=True)
    assert out.stdout.strip() == "False"


def test_fetch_with_a_factory_never_imports_cdsapi(raw, monkeypatch):
    monkeypatch.setitem(sys.modules, "cdsapi", None)  # any import of it now raises
    r = _req(start=date(2001, 1, 1), end=date(2001, 1, 1))
    assert wc.fetch(r, approved_bytes=1e9, client_factory=lambda: FakeClient(b"x\n")).exists()


def test_the_default_client_is_cdsapi_built_quietly(raw, monkeypatch):
    seen = {}

    class Client(FakeClient):
        def __init__(self, **kw):
            seen.update(kw)
            super().__init__(b"x\n")

    monkeypatch.setitem(sys.modules, "cdsapi", types.SimpleNamespace(Client=Client))
    r = _req(start=date(2001, 1, 1), end=date(2001, 1, 1))
    assert wc.fetch(r, approved_bytes=1e9).exists()
    assert seen == {"quiet": True, "progress": False, "retry_max": 5}  # the literal, so a changed bound shows


# --- reading the CSV --------------------------------------------------------------------

def _csv(tmp_path, text, name="s.csv"):
    p = tmp_path / name
    p.write_text(text)
    return p


def test_load_hourly_converts_kelvin_and_metres(tmp_path):
    f = wc.load_hourly(_csv(tmp_path, "valid_time,t2m,d2m,tp\n2001-01-01 01:00:00,283.15,280.15,0.001\n"
                                      "2001-01-01 00:00:00,273.15,270.15,0.0\n"))
    assert list(f.columns) == ["t2m_c", "d2m_c", "tp_mm"] and f.index.name == "valid_time"
    assert str(f.index.tz) == "UTC" and f.index.is_monotonic_increasing
    assert f["t2m_c"].tolist() == pytest.approx([0.0, 10.0])
    assert f["d2m_c"].tolist() == pytest.approx([-3.0, 7.0])
    assert f["tp_mm"].tolist() == pytest.approx([0.0, 1.0])


def test_load_hourly_reads_the_time_column_as_utc(tmp_path):
    a = wc.load_hourly(_csv(tmp_path, "time,t2m\n2001-01-01 00:00:00,280\n", "a.csv"))
    b = wc.load_hourly(_csv(tmp_path, "valid_time,t2m\n2001-01-01 00:00:00+00:00,280\n", "b.csv"))
    c = wc.load_hourly(_csv(tmp_path, "date,t2m\n2001-01-01T01:00:00+01:00,280\n", "c.csv"))
    assert list(a.index) == list(b.index) == list(c.index) == [pd.Timestamp("2001-01-01", tz="UTC")]


@pytest.mark.parametrize("text,match", [
    ("valid_time,t2m,expver\n2001-01-01 00:00:00,280,1\n", "unexpected columns"),
    ("valid_time,t2m,number\n2001-01-01 00:00:00,280,0\n", "unexpected columns"),
    ("valid_time,2m_temperature\n2001-01-01 00:00:00,280\n", "unexpected columns"),
    ("valid_time,latitude,longitude\n2001-01-01 00:00:00,1,1\n", "unexpected columns"),
    ("valid_time,time,t2m\n2001-01-01 00:00:00,2001-01-01 00:00:00,280\n", "exactly one time column"),
    ("t2m,tp\n280,0\n", "exactly one time column"),
    ("valid_time,t2m\n2001-01-01 00:00:00,10.5\n", "not kelvin"),
    ("valid_time,t2m\n2001-01-01 00:00:00,169.9\n", "not kelvin"),
    ("valid_time,t2m\n2001-01-01 00:00:00,95.0\n", "not kelvin"),     # a hot day in Fahrenheit
    ("valid_time,t2m\n2001-01-01 00:00:00,25.0\n", "not kelvin"),     # a summer day in Celsius
    ("valid_time,d2m\n2001-01-01 00:00:00,350\n", "not kelvin"),
    ("valid_time,tp\n2001-01-01 00:00:00,2.0\n", "not metres"),
    ("valid_time,tp\n2001-01-01 00:00:00,0.6\n", "not metres"),       # a wet hour in mm
    ("valid_time,latitude,longitude,t2m\n2001-01-01 00:00:00,,,280\n2001-01-01 01:00:00,,,281\n",
     "blank coordinates"),
    ("valid_time,latitude,longitude,t2m\n2001-01-01 00:00:00,44.75,,280\n", "blank coordinates"),
    ("valid_time,tp\n2001-01-01 00:00:00,-0.0001\n", "not metres"),
    ("valid_time,t2m\n2001-01-01 00:00:00,280\n2001-01-01 00:00:00,281\n", "duplicate"),
    ("valid_time,t2m\n2001-01-01 00:30:00,280\n", "not on the hour"),
    ("valid_time,t2m\n,280\n", "blank valid times"),
    ("valid_time,t2m\n2001-01-01 00:00:00,28O\n", "not a number"),
    ("valid_time,latitude,t2m\n2001-01-01 00:00:00,44.75,280\n", "not both"),
    ("valid_time,latitude,longitude,t2m\n2001-01-01 00:00:00,44.75,-0.5,280\n2001-01-01 01:00:00,45.0,-0.5,280\n",
     "coordinates change")])
def test_load_hourly_refuses_what_it_does_not_know(tmp_path, text, match):
    with pytest.raises(ValueError, match=match):
        wc.load_hourly(_csv(tmp_path, text))


def test_load_hourly_checks_the_served_point(tmp_path):
    p = _csv(tmp_path, "valid_time,latitude,longitude,t2m\n2001-01-01 00:00:00,44.75,-0.5,280\n")
    assert len(wc.load_hourly(p, point=(44.75, -0.5))) == 1
    with pytest.raises(ValueError, match="not the snapped"):
        wc.load_hourly(p, point=(44.75, -0.25))
    with pytest.raises(ValueError, match="not the snapped"):
        wc.load_hourly(p, point=(45.0, -0.5))


def test_unit_bounds_hold_at_their_edges(tmp_path):
    f = wc.load_hourly(_csv(tmp_path, "valid_time,t2m,tp\n2001-01-01 00:00:00,170.0,0.5\n"
                                      "2001-01-01 01:00:00,340.0,0.0\n"))
    assert f["t2m_c"].tolist() == pytest.approx([170.0 - 273.15, 340.0 - 273.15])
    assert f["tp_mm"].tolist() == pytest.approx([500.0, 0.0])


def test_a_blank_value_stays_missing(tmp_path):
    f = wc.load_hourly(_csv(tmp_path, "valid_time,t2m\n2001-01-01 00:00:00,\n2001-01-01 01:00:00,280\n"))
    assert f["t2m_c"].isna().tolist() == [True, False]


# --- the three windows, on hand-computable series --------------------------------------

def _frame(first, last, **cols):
    idx = pd.date_range(pd.Timestamp(first, tz="UTC"), pd.Timestamp(last, tz="UTC"), freq="h", name="valid_time")
    return pd.DataFrame({c: float(v) for c, v in cols.items()}, index=idx)


def _ts(s):
    return pd.Timestamp(s, tz="UTC")


def test_degrees_uses_hours_00_to_23_of_apr_1_to_sep_30():
    f = _frame("2001-03-31 00:00", "2001-10-01 23:00", t2m_c=15)
    f.loc[_ts("2001-03-31 23:00"), "t2m_c"] = -9999.0   # outside
    f.loc[_ts("2001-10-01 00:00"), "t2m_c"] = -9999.0   # outside
    f.loc[_ts("2001-04-01 00:00"), "t2m_c"] = 15 + 24 * 183  # inside: lifts the mean by exactly 1
    f.loc[_ts("2001-09-30 23:00"), "t2m_c"] = 15 + 24 * 183  # inside: and by 1 more
    assert wc.degrees(f, 2001) == pytest.approx(17.0, abs=1e-9)


def test_degrees_on_one_warm_day():
    f = _frame("2001-04-01 00:00", "2001-09-30 23:00", t2m_c=0)
    f.loc[f.index.date == date(2001, 4, 1), "t2m_c"] = 183.0  # one day at 183 lifts 183 days' mean by 1
    assert wc.degrees(f, 2001) == pytest.approx(1.0, abs=1e-9)


def test_degrees_refuses_a_missing_hour_inside_only():
    f = _frame("2001-03-31 00:00", "2001-10-01 23:00", t2m_c=15)
    assert wc.degrees(f.drop([_ts("2001-03-31 23:00"), _ts("2001-10-01 00:00")]), 2001) == pytest.approx(15.0)
    with pytest.raises(wc.MissingHours, match="1 of 4392 hours missing"):
        wc.degrees(f.drop(_ts("2001-04-01 00:00")), 2001)
    g = f.copy()
    g.loc[_ts("2001-09-30 23:00"), "t2m_c"] = float("nan")
    with pytest.raises(wc.MissingHours, match="1 of 4392"):
        wc.degrees(g, 2001)


def test_hrain_counts_the_midnight_after_the_last_day_not_the_first():
    f = _frame("2001-07-31 00:00", "2001-10-01 23:00", tp_mm=0.5)
    f.loc[_ts("2001-07-31 23:00"), "tp_mm"] = 1000.0  # before
    f.loc[_ts("2001-08-01 00:00"), "tp_mm"] = 1000.0  # rain of Jul 31 23:00-24:00: outside
    f.loc[_ts("2001-10-01 00:00"), "tp_mm"] = 7.0     # rain of Sep 30 23:00-24:00: inside
    f.loc[_ts("2001-10-01 01:00"), "tp_mm"] = 1000.0  # after
    assert wc.hrain(f, 2001) == pytest.approx(1463 * 0.5 + 7.0)


def test_hrain_missing_hours_follow_the_accumulation_window():
    f = _frame("2001-07-31 00:00", "2001-10-01 23:00", tp_mm=0.5)
    assert wc.hrain(f.drop(_ts("2001-08-01 00:00")), 2001) == pytest.approx(732.0)
    with pytest.raises(wc.MissingHours, match="1 of 1464"):
        wc.hrain(f.drop(_ts("2001-10-01 00:00")), 2001)
    with pytest.raises(wc.MissingHours, match="1 of 1464"):
        wc.hrain(f.drop(_ts("2001-08-01 01:00")), 2001)


def test_wrain_spans_october_before_to_march_with_leap_february():
    f = _frame("2022-09-01 00:00", "2024-04-30 23:00", tp_mm=0.5)
    assert wc.wrain(f, 2024) == pytest.approx(183 * 24 * 0.5)  # Oct 1 2023..Mar 31 2024 has Feb 29
    assert wc.wrain(f, 2023) == pytest.approx(182 * 24 * 0.5)


def test_wrain_window_edges():
    f = _frame("2023-09-30 00:00", "2024-04-01 23:00", tp_mm=0.5)
    f.loc[_ts("2023-10-01 00:00"), "tp_mm"] = 1000.0  # rain of Sep 30: outside
    f.loc[_ts("2024-04-01 00:00"), "tp_mm"] = 7.0     # rain of Mar 31 23:00-24:00: inside
    f.loc[_ts("2024-04-01 01:00"), "tp_mm"] = 1000.0  # outside
    assert wc.wrain(f, 2024) == pytest.approx((183 * 24 - 1) * 0.5 + 7.0)
    with pytest.raises(wc.MissingHours, match="hours missing"):
        wc.wrain(f, 2023)  # needs Oct 2022, which the frame does not hold


def test_a_frame_without_the_column_is_missing():
    with pytest.raises(wc.MissingHours, match="no tp_mm column"):
        wc.hrain(_frame("2001-07-31 00:00", "2001-10-01 23:00", t2m_c=1), 2001)


def test_fetch_load_and_features_end_to_end(raw):
    """SYNTHETIC end to end: 288.15 K and 0.0005 m every hour give 15 C and 0.5 mm an hour."""
    r = _req(start=date(2001, 3, 31), end=date(2001, 10, 1))
    body = synthetic_csv("2001-03-31 00:00", "2001-10-01 23:00", coords=(44.75, -0.5), suffix="+00:00")
    p = wc.fetch(r, approved_bytes=wc.estimate(r).bytes, client_factory=lambda: FakeClient(body))
    f = wc.load_hourly(p, point=r.snapped_point())
    assert wc.degrees(f, 2001) == pytest.approx(15.0) and wc.hrain(f, 2001) == pytest.approx(1464 * 0.5)
    assert wc.estimate(r).rows == len(f)  # one row per valid time, as the estimate assumes


# --- the CLI ----------------------------------------------------------------------------

ARGS = ["era5-cds", "--lat", "44.84", "--lon", "-0.58", "--start", "2001-01-01", "--end", "2001-12-31"]


def test_cli_plan_is_the_default_and_calls_nothing(raw, monkeypatch, capsys):
    monkeypatch.setattr(wc, "_cds_client", _no_client)
    monkeypatch.setattr(wc, "fetch", lambda *a, **k: pytest.fail("plan fetched"))
    assert main(ARGS) == 0
    out = json.loads(capsys.readouterr().out)
    assert out["request"] == _req().request_dict() and out["estimated_bytes"] == 700864
    assert out["snapped_point"] == {"latitude": 44.75, "longitude": -0.5} and out["cached"] is False
    assert main(ARGS + ["--plan", "--var", "d2m", "--var", "tp"]) == 0
    assert json.loads(capsys.readouterr().out)["request"]["variable"] == [D, P]
    assert out["is_p0_1_cell"] is False


def test_cli_plan_for_p0_1_names_its_cell(raw, monkeypatch, capsys):
    monkeypatch.setattr(wc, "_cds_client", _no_client)
    assert main(["era5-cds", "--lat", "44.83", "--lon", "-0.69", "--start", "1950-10-01", "--end", "1980-10-01"]) == 0
    out = json.loads(capsys.readouterr().out)
    assert out["snapped_point"] == {"latitude": 44.75, "longitude": -0.75} and out["is_p0_1_cell"] is True
    assert out["complete_vintages"]["hrain"] == [1951, 1980]


def test_cli_fetch_passes_the_approved_megabytes(raw, monkeypatch, capsys):
    got = {}

    def fake_fetch(req, *, approved_bytes):
        got.update(req=req, approved_bytes=approved_bytes)
        return LAB_ROOT / "data" / "raw" / "era5_cds" / "k.csv"

    monkeypatch.setattr(wc, "fetch", fake_fetch)
    assert main(ARGS + ["--fetch", "--approved-mb", "2.5"]) == 0
    assert got["approved_bytes"] == 2.5e6 and got["req"] == _req()
    assert capsys.readouterr().out.strip() == "data/raw/era5_cds/k.csv"


@pytest.mark.parametrize("extra", [["--fetch"], ["--plan", "--fetch", "--approved-mb", "1"], ["--var", "2t"]])
def test_cli_refuses_an_incomplete_fetch(raw, monkeypatch, extra):
    monkeypatch.setattr(wc, "fetch", lambda *a, **k: pytest.fail("fetched"))
    with pytest.raises(SystemExit):
        main(ARGS + extra)


@pytest.mark.parametrize("mb", ["nan", "inf", "-inf", "0", "-1"])
def test_cli_refuses_an_approval_that_is_not_a_positive_finite_number(raw, monkeypatch, capsys, mb):
    monkeypatch.setattr(wc, "fetch", lambda *a, **k: pytest.fail(f"fetched with {k}"))
    with pytest.raises(SystemExit):
        main(ARGS + ["--fetch", f"--approved-mb={mb}"])
    assert "need a positive, finite number of MB" in capsys.readouterr().err


# --- the mutation run never writes the lab -----------------------------------------------

def _mutator():
    spec = importlib.util.spec_from_file_location("mutate_weather_cds", Path(__file__).with_name("mutate_weather_cds.py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)  # defines only: the run is behind __main__
    return mod


def test_the_mutation_run_never_writes_the_lab(tmp_path):
    """Two runs once shared one snapshot file, and a race left a mutant in the untracked module.

    Every mutant now goes into a private copy, so the lab is never written: not even written and
    restored, which the mtimes would show.
    """
    mut = _mutator()
    lab = tmp_path / "lab"
    files = {"flavorlab/__init__.py": "", "flavorlab/weather_cds.py": "X = 1\n", "flavorlab/__main__.py": "Y = 1\n",
             "tests/test_weather_cds.py": ("from flavorlab import __main__ as m, weather_cds as w\n\n\n"
                                           "def test_x():\n    assert w.X == 1 and m.Y == 1\n"),
             "tests/mutate_weather_cds.py": "", "pytest.ini": "[pytest]\npythonpath = .\n", ".gitignore": ""}
    for rel, text in files.items():
        (lab / rel).parent.mkdir(parents=True, exist_ok=True)
        (lab / rel).write_text(text)
    seen = {p: (p.read_bytes(), p.stat().st_mtime_ns) for p in lab.rglob("*") if p.is_file()}
    snap = tmp_path / "snap"
    got = mut.run(lab, snap, [("x", "X = 1", "X = 2"), ("y", "Y = 1", "Y = 2", "cli")])
    assert got == [("x", "RED"), ("y", "RED")]
    assert {p: (p.read_bytes(), p.stat().st_mtime_ns) for p in lab.rglob("*") if p.is_file()} == seen
    assert list(snap.iterdir()) == []  # the private copy is removed after a clean run
