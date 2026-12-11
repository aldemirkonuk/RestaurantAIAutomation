"""Re-download every dataset in data/MANIFEST.json to its manifest path (ADR 0363 ruling 2).

    python3.11 -m likinglab.fetch            download what is missing, verify all, extract CRAN tarballs
    python3.11 -m likinglab.fetch --verify   verify only, no network

The manifest is the authority: a file is accepted only if its size AND sha256 equal the manifest's.
A mismatch is reported and the file kept as <name>.mismatch; the manifest is never rewritten here.
Sources the manifest excludes are refused by host before any request. Hashes of what was fetched are
written to data/FETCH-LOG.json. Nothing here logs in, creates an account or reads production data.
"""
from __future__ import annotations

import hashlib
import io
import json
import sys
import subprocess
import tarfile
import zipfile
from pathlib import Path
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parent.parent
MANIFEST = ROOT / "data" / "MANIFEST.json"
LOG = ROOT / "data" / "FETCH-LOG.json"
UA = "liking-study-fetch/1 (research reproduction; manifest-governed)"

# Hosts the manifest's excluded_sources forbid, plus the standing founder ruling (alko.fi, weather archive).
# Dryad: robots disallow. Kaggle: login. Rating-site hosts: terms forbid scraping.
EXCLUDED_HOSTS = ("alko.fi", "archive-api.open-meteo.com", "open-meteo.com", "datadryad.org", "dryad",
                  "kaggle.com", "vivino.com", "x-wines", "beeradvocate.com", "ratebeer.com",
                  "cellartracker.com", "ukbiobank.ac.uk")
ALLOWED_HOSTS = {"cran.r-project.org", "raw.githubusercontent.com", "zenodo.org", "data.mendeley.com"}
# Mendeley's official bulk-zip endpoint redirects to its own signed-URL cache bucket; allowed as a redirect target only.
REDIRECT_ONLY_HOSTS = {"prod-dcd-datasets-cache-zipfiles.s3.eu-west-1.amazonaws.com"}

GH = "https://raw.githubusercontent.com"
CRAN = "https://cran.r-project.org/src/contrib/"
URLS = {  # (dataset id, file name) -> URL; Zenodo and Mendeley are resolved from their public APIs
    ("cran_sensominer", "SensoMineR_1.28.tar.gz"): CRAN + "SensoMineR_1.28.tar.gz",
    ("cran_lmertest", "lmerTest_3.2-1.tar.gz"): CRAN + "lmerTest_3.2-1.tar.gz",
    ("cran_clustvarlv", "ClustVarLV_2.1.1.tar.gz"): CRAN + "ClustVarLV_2.1.1.tar.gz",
    ("cran_cata", "cata_0.1.2.0.tar.gz"): CRAN + "cata_0.1.2.0.tar.gz",
    ("tidytuesday_coffee", "coffee_survey.csv"): GH + "/rfordatascience/tidytuesday/main/data/2024/2024-05-14/coffee_survey.csv",
    ("tidytuesday_coffee", "readme.md"): GH + "/rfordatascience/tidytuesday/main/data/2024/2024-05-14/readme.md",
    ("tidytuesday_coffee", "LICENSE"): GH + "/rfordatascience/tidytuesday/main/LICENSE",
    ("fivethirtyeight_foodworldcup", "food-world-cup-data.csv"): GH + "/fivethirtyeight/data/master/food-world-cup/food-world-cup-data.csv",
    ("fivethirtyeight_foodworldcup", "README.md"): GH + "/fivethirtyeight/data/master/food-world-cup/README.md",
    ("fivethirtyeight_foodworldcup", "LICENSE"): GH + "/fivethirtyeight/data/master/LICENSE",
    ("fivethirtyeight_candy", "candy-data.csv"): GH + "/fivethirtyeight/data/master/candy-power-ranking/candy-data.csv",
    ("fivethirtyeight_candy", "README.md"): GH + "/fivethirtyeight/data/master/candy-power-ranking/README.md",
    **{("d4cs_beer", f): GH + "/mortenarendt/data4consumerscience/master/data/" + f
       for f in ("beerliking.rda", "beercata.rda", "beerdemo.rda")},
    ("d4cs_beer", "LICENSE"): GH + "/mortenarendt/data4consumerscience/master/LICENSE",
}
ZENODO = {"zenodo_ucdavis_coffee": "7542610"}
MENDELEY = {"mendeley_bordeaux_rioja": ("f9wtj7s9b8", 1), "mendeley_spirits_mexicali": ("kwzrstb9fb", 1),
            "mendeley_chuhai": ("729tsts8ng", 2), "mendeley_multicategory": ("fshtbhffth", 2)}


def check_host(url: str, redirect: bool = False) -> None:
    host = (urlparse(url).hostname or "").lower()
    ok = ALLOWED_HOSTS | (REDIRECT_ONLY_HOSTS if redirect else set())
    if any(x in host for x in EXCLUDED_HOSTS) or host not in ok:
        raise SystemExit(f"REFUSED (excluded or unlisted host): {host}")


def get(url: str) -> bytes:
    """Fetch through curl: it uses the system trust store (Python's bundled CAs reject this machine's
    TLS chain); certificate verification stays ON. The final URL after redirects is host-checked too."""
    check_host(url)
    r = subprocess.run(["curl", "-fsSL", "--max-time", "300", "--max-filesize", str(1 << 30), "-A", UA,
                        "-w", "\n%{url_effective}", url], capture_output=True)
    if r.returncode:
        raise SystemExit(f"curl failed ({r.returncode}) for {url}: {r.stderr.decode()[:200]}")
    body, _, final = r.stdout.rpartition(b"\n")
    check_host(final.decode(), redirect=True)
    return body


def sha(b: bytes) -> str:
    return hashlib.sha256(b).hexdigest()


def resolve(ds_id: str, name: str, cache: dict) -> str:
    if (ds_id, name) in URLS:
        return URLS[(ds_id, name)]
    if ds_id in ZENODO:
        return f"https://zenodo.org/api/records/{ZENODO[ds_id]}/files/{name}/content"
    if ds_id in MENDELEY:   # the per-file download URL answers 403; the dataset's own bulk zip works
        did, ver = MENDELEY[ds_id]
        return f"https://data.mendeley.com/public-api/zip/{did}/download/{ver}"
    raise SystemExit(f"no source URL for {ds_id}/{name}")


def ds_id_is_zip(ds_id: str) -> bool:
    return ds_id in MENDELEY


def extract(path: Path) -> None:
    """CRAN tarballs unpack beside themselves: data/raw/cran/<Pkg>/<Pkg>/... (what extract_cran.R reads)."""
    with tarfile.open(path) as t:
        base = path.parent.resolve()
        for m in t.getmembers():  # this Python predates tarfile's filter=; refuse unsafe members by hand
            if not (m.isfile() or m.isdir()) or not (base / m.name).resolve().is_relative_to(base):
                raise SystemExit(f"unsafe tar member {m.name!r} in {path.name}")
        t.extractall(base)


def main(argv: list[str]) -> int:
    verify_only = "--verify" in argv
    man = json.loads(MANIFEST.read_text())
    cap, total, bad, log, cache = man["cap_bytes"], 0, [], [], {}
    planned = sum(f["bytes"] for d in man["datasets"] for f in d["files"])
    if planned > cap:
        raise SystemExit(f"manifest lists {planned} bytes, over cap {cap}")
    for d in man["datasets"]:
        for f in d["files"]:
            p = ROOT / f["path"]
            ok = p.is_file() and p.stat().st_size == f["bytes"] and sha(p.read_bytes()) == f["sha256"]
            if not ok and not verify_only:
                url = resolve(d["id"], p.name, cache)
                body = get(url)
                if ds_id_is_zip(d["id"]):   # take the manifest-named member out of the dataset zip
                    with zipfile.ZipFile(io.BytesIO(body)) as z:
                        names = [n for n in z.namelist() if Path(n).name == p.name]
                        if not names:   # renamed inside the zip: match on the manifest size; the sha256 check still decides
                            names = [i.filename for i in z.infolist() if i.file_size == f["bytes"]]
                        if len(names) != 1:
                            raise SystemExit(f"{p.name}: {len(names)} matches in zip")
                        body = z.read(names[0])
                if total + len(body) > cap:
                    raise SystemExit("cap exceeded")
                p.parent.mkdir(parents=True, exist_ok=True)
                if len(body) == f["bytes"] and sha(body) == f["sha256"]:
                    p.write_bytes(body)
                    ok = True
                else:
                    p.with_name(p.name + ".mismatch").write_bytes(body)
                    log.append({"id": d["id"], "path": f["path"], "url": url, "bytes": len(body), "sha256": sha(body), "status": "MISMATCH"})
                    bad.append(f["path"])
                    continue
            if not ok:
                bad.append(f["path"])
                continue
            total += f["bytes"]
            if p.name.endswith(".tar.gz") and not verify_only:
                extract(p)
            log.append({"id": d["id"], "path": f["path"], "bytes": f["bytes"], "sha256": f["sha256"], "status": "OK"})
    if not verify_only:
        LOG.write_text(json.dumps({"cap_bytes": cap, "total_bytes": total, "files": log}, indent=1) + "\n")
    print(f"{len(log) - len(bad)} ok, {len(bad)} bad, {total} bytes of {cap} cap")
    for b in bad:
        print("BAD", b)
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
