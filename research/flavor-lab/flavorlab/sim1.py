"""SIM-1: the Tuzlu Rüzgar quarter, re-dealt (LAB-PROGRAM.md sections 4 and 10.7; target I-1 only).

The owner-quarter sim's gen.py (copied verbatim, with its inputs, into data/sim/tuzlu_v1/)
deals each day's sold lines to that day's checks without looking at what they are:
one shuffle per day, then round-robin. Food and drink are never chosen together, so
any pairing the live gate names on these checks is a false positive.

- `regenerate()` runs the copied gen.py on the copied inputs in a temp dir and
  checks the feed against the digest taken when the files were copied.
- `deal()` is the POS half of gen.py, ported, with the shuffle seed as a parameter.
  `deal(SEED_REALISED)` reproduces the realised feed exactly (tested), so a re-deal
  differs from it only in the shuffle.
- `pooled=True` is a diagnostic null: every line of the quarter is shuffled across
  days before the deal, which removes the day-to-day menu changes that the per-day
  deal keeps.
"""

from __future__ import annotations

import glob
import gzip
import hashlib
import json
import random
import shutil
import subprocess
import sys
import tempfile
from collections import defaultdict
from pathlib import Path

from .provenance import LAB_ROOT

SIM_DIR = LAB_ROOT / "data" / "sim" / "tuzlu_v1"
SEED_REALISED = "tr-"  # gen.py: random.Random('tr-' + day)
SPECIAL = ("booth:", "event:")


def manifest() -> dict:
    return json.loads((SIM_DIR / "manifest.json").read_text())


def _unpack(dst: Path) -> None:
    (dst / "run").mkdir(parents=True)
    (dst / "venue").mkdir()
    shutil.copy(SIM_DIR / "gen.py", dst / "run" / "gen.py")
    for name, meta in manifest()["files"].items():
        if name.endswith(".gz"):
            (dst / meta["original"]).write_bytes(gzip.decompress((SIM_DIR / name).read_bytes()))


def feed_digest(feed_dir: Path) -> tuple[int, str]:
    h, n = hashlib.sha256(), 0
    for f in sorted(glob.glob(str(feed_dir / "pos-*.json"))):
        for c in json.loads(Path(f).read_text()):
            h.update(json.dumps([c["externalCheckId"], [[i["name"], i["qty"]] for i in c["items"]]],
                                ensure_ascii=False).encode())
            n += 1
    return n, h.hexdigest()


def checks_digest(checks: list[dict]) -> tuple[int, str]:
    h = hashlib.sha256()
    for c in checks:
        h.update(json.dumps([c["id"], [[i["name"], i["qty"]] for i in c["items"]]], ensure_ascii=False).encode())
    return len(checks), h.hexdigest()


def regenerate() -> dict:
    """Run the copied gen.py; return deal inputs (per-day units and covers, item key -> name/category)."""
    for name, meta in manifest()["files"].items():
        raw = (SIM_DIR / name).read_bytes()
        raw = gzip.decompress(raw) if name.endswith(".gz") else raw
        if hashlib.sha256(raw).hexdigest() != meta["sha256_original"]:
            raise ValueError(f"{name}: does not match the sha256 recorded when it was copied")
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        _unpack(root)
        subprocess.run([sys.executable, str(root / "run" / "gen.py")], check=True, capture_output=True)
        feed = root / "run" / "feed"
        n, digest = feed_digest(feed)
        want = manifest()["realised_feed"]
        if (n, digest) != (want["checks"], want["sha256_checks_items"]):
            raise ValueError(f"gen.py on the copied inputs gave {n} checks / {digest}, not the realised feed")
        items = {}
        for f in sorted(glob.glob(str(feed / "pos-*.json"))):
            for c in json.loads(Path(f).read_text()):
                for i in c["items"]:
                    items[i["externalItemId"]] = {"name": i["name"], "category": i["category"]}
        q = json.loads((root / "venue" / "quarter-ledger.json").read_text())
    daily = {d["date"]: d for d in q["daily"]}
    days = [{"date": day, "lunch_covers": daily[day]["lunch_covers"], "dinner_covers": daily[day]["dinner_covers"],
             "event_covers": daily[day].get("event_covers", 0), "units": q["daily_units"][day]}
            for day in sorted(q["daily_units"]) if daily[day].get("in_quarter")]
    return {"days": days, "items": items, "ledger_seed": q["seed"]}


def redeal_prefix(base: int, r: int) -> str:
    return f"m1b-{base}-{r}-"


def deal(inputs: dict, prefix: str, *, pooled: bool = False) -> list[dict]:
    """gen.py's POS deal; each day shuffles with random.Random(prefix + date). SEED_REALISED gives the realised feed."""
    per_day = []
    for d in inputs["days"]:
        lines = []
        for key, n in d["units"].items():
            lines += [key] * int(n)
        per_day.append([k for k in lines if not k.startswith(SPECIAL)])
    if pooled:
        pool = [k for lines in per_day for k in lines]
        random.Random(prefix + "pooled").shuffle(pool)
        cut, per_day = 0, []
        for d in inputs["days"]:
            n = sum(int(v) for k, v in d["units"].items() if not k.startswith(SPECIAL))
            per_day.append(pool[cut:cut + n])
            cut += n
    out = []
    for d, lines in zip(inputs["days"], per_day):
        day = d["date"]
        rnd = random.Random(prefix + day)
        rnd.shuffle(lines)
        services = []
        if d["lunch_covers"]:
            services.append(("L", d["lunch_covers"]))
        if d["dinner_covers"] + d["event_covers"]:
            services.append(("D", d["dinner_covers"] + d["event_covers"]))
        total = sum(s[1] for s in services)
        if services and services[-1][0] == "L":
            services[-1] = ("D",) + services[-1][1:]
        checks = []
        for stag, covers in services:
            n_checks = max(1, round(covers / 2.6))
            share = covers / total
            take = lines[:round(len(lines) * share)] if stag == "L" else lines
            if stag == "L":
                lines = lines[len(take):]
            mine = [[] for _ in range(n_checks)]
            for j, key in enumerate(take):
                mine[j % n_checks].append(key)
            checks += [(f"TR-{day}-{stag}{i + 1:03d}", keys) for i, keys in enumerate(mine)]
        for cid, keys in checks:
            if keys:
                out.append(_check(cid, day, keys, inputs["items"]))
        special = defaultdict(list)  # one entry per key, qty as sold (gen.py keeps qty 0 entries too)
        for key, n in d["units"].items():
            if key.startswith(SPECIAL):
                it = inputs["items"].get(key, {"name": None, "category": None})
                special[key.split(":")[0]].append({"name": it["name"], "qty": int(n), "category": it["category"]})
        for kind, its in special.items():
            out.append({"id": f"TR-{day}-{kind.upper()}", "day": day, "items": its})
    return out


def _check(cid: str, day: str, keys: list[str], items: dict) -> dict:
    agg: dict[str, int] = defaultdict(int)
    for k in keys:
        agg[k] += 1
    return {"id": cid, "day": day, "items": [{"name": items[k]["name"], "qty": n, "category": items[k]["category"]}
                                            for k, n in agg.items()]}
