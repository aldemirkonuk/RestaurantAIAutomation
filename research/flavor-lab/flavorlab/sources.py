"""External sources the lab can fetch, pinned by URL and sha256.

Raw files land in data/raw/<source_id>/ (gitignored) and are never edited:
`fetch` refuses a file whose hash differs from the pin, so a silently changed
upstream fails loudly instead of shifting every number downstream. Each source
also registers its dataset card. Licences were verified in phase 0
(docs/evidence/phase0/G-*.md, H-*.md).
"""

from __future__ import annotations

import ssl
import urllib.request
from dataclasses import dataclass
from pathlib import Path

from .provenance import LAB_ROOT, DatasetCard, sha256_of, upsert

RAW = LAB_ROOT / "data" / "raw"


@dataclass(frozen=True)
class RawFile:
    name: str
    url: str
    sha256: str


@dataclass(frozen=True)
class Source:
    card: DatasetCard
    files: tuple[RawFile, ...]


_UCI = "https://archive.ics.uci.edu/ml/machine-learning-databases/wine-quality/"
_SOMM_REV = "6681131052c3b392b77f2b71bf71bc925589bb1a"  # dataset commit, so a re-upload cannot move the file
_SOMM = f"https://huggingface.co/datasets/sommify/sommbench/resolve/{_SOMM_REV}/"

SOURCES: dict[str, Source] = {
    "uci_wine_quality": Source(
        card=DatasetCard(
            dataset_id="uci_wine_quality",
            title="Wine Quality (Cortez et al. 2009): vinho verde physicochemistry + sensory quality score",
            origin="real",
            generator="panel",
            source="UCI ML Repository, doi:10.24432/C56S3T; Cortez et al., Decision Support Systems 47(4) 2009",
            licence="CC BY 4.0 (cite UCI; Kaggle mirrors carry ODbL and are not used)",
            licence_class="open",
            version="uci-2009",
            n_records=1599 + 4898,
            notes="quality = median of >= 3 expert evaluations on 0-10 (observed 3-9); 11 lab measurements per "
                  "wine; one region (Minho, Portugal), one style. Exact duplicate rows exist (240 red and 937 white beyond the first copy, "
                  "measured 2026-10-02) "
                  "and must not straddle a split. Map: docs/evidence/phase0/G-external-wine-beverage-data.md:88.",
        ),
        files=(
            RawFile("winequality-red.csv", _UCI + "winequality-red.csv",
                    "4a402cf041b025d4566d954c3b9ba8635a3a8a01e039005d97d6a710278cf05e"),
            RawFile("winequality-white.csv", _UCI + "winequality-white.csv",
                    "76c3f809815c17c07212622f776311faeb31e87610d52c26d87d6e361b169836"),
        ),
    ),
    "sommbench_fwp": Source(
        card=DatasetCard(
            dataset_id="sommbench_fwp",
            title="SommBench FWP: yes/no food-wine pairing verdicts, 1,000 wine x recipe rows",
            origin="real",
            generator="published_table",
            source="huggingface.co/datasets/sommify/sommbench @ " + _SOMM_REV + "; Brach et al. 2026, arXiv:2603.12117",
            licence="CC BY-NC 4.0",
            licence_class="non_commercial",
            version="hf:" + _SOMM_REV[:12],
            n_records=1000,
            notes="Labels built 'in close collaboration with a professional sommelier' (paper section 1); the "
                  "paper's future work asks for a multi-sommelier panel, so agreement is unmeasured. Every recipe "
                  "carries one label across all its wines, so it cannot measure wine x dish interaction: "
                  "results/phase1/fwp_shortcut.v1.0.0.json. Eval-only (ADR 0263 ruling 11).",
        ),
        files=(RawFile("fwp-test.parquet", _SOMM + "fwp/test-00000-of-00001.parquet",
                       "c4ca6113c0587a1aa1927528dcf5df0e1966cfe7b9faa32dd4a7ccff3d0d4ce8"),),
    ),
    "sommbench_wfc": Source(
        card=DatasetCard(
            dataset_id="sommbench_wfc",
            title="SommBench WFC: 1,000 retail wines with stated sugar, ABV and sweetness/acidity/body bands",
            origin="real",
            generator="published_table",
            source="huggingface.co/datasets/sommify/sommbench @ " + _SOMM_REV + "; rows link to alko.fi product pages",
            licence="CC BY-NC 4.0 (Alko's own terms for the underlying pages unverified)",
            licence_class="non_commercial",
            version="hf:" + _SOMM_REV[:12],
            n_records=1000,
            notes="M1's frozen external test set (docs/evidence/design/LAB-PROGRAM.md section 10). Opened during "
                  "design for column and label counts only (declared there, section 2.4). Eval-only.",
        ),
        files=(RawFile("wfc-test.parquet", _SOMM + "wfc/test-00000-of-00001.parquet",
                       "557811f53f9a9dccc6896381c00c7b803fa12f737da7d24ad7db9ce09fe2822c"),),
    ),
}


def _tls() -> ssl.SSLContext:
    # python.org builds on macOS ship without a CA store; certifi's bundle is the usual fix.
    try:
        import certifi
        return ssl.create_default_context(cafile=certifi.where())
    except ImportError:
        return ssl.create_default_context()


def raw_path(source_id: str, name: str) -> Path:
    return RAW / source_id / name


def fetch(source_id: str) -> list[Path]:
    src = SOURCES[source_id]
    out: list[Path] = []
    for f in src.files:
        p = raw_path(source_id, f.name)
        if not p.exists():
            p.parent.mkdir(parents=True, exist_ok=True)
            tmp = p.with_suffix(p.suffix + ".part")
            with urllib.request.urlopen(f.url, timeout=60, context=_tls()) as r, open(tmp, "wb") as fh:
                fh.write(r.read())
            tmp.rename(p)
        got = sha256_of(p)
        if got != f.sha256:
            raise RuntimeError(f"{p}: sha256 {got} != pinned {f.sha256}; upstream changed or file was edited")
        p.chmod(0o444)  # raw data is read-only
        out.append(p)
    upsert(src.card)
    return out
