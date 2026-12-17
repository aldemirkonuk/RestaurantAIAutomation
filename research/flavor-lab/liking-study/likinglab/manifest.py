"""One auditable list of every dataset this study downloaded, and every source it refused.

The cards below are written by hand (title, where it came from, licence, what it may be
used for). Sizes and sha256 are recomputed from the files on disk every time, so the
manifest cannot drift from what is actually there.

    python3.11 -m likinglab.manifest            -> data/MANIFEST.json
    python3.11 -m likinglab.manifest --check    -> exit 1 if a file is missing, changed, or uncarded

Licence classes
    open          the licence allows reuse (public domain, MIT, GPL, CC BY)
    terms-limited the licence is open but the hosting site reserves text-and-data-mining or
                  AI-training rights, or the upstream licence could not be confirmed
Allowed use
    development   may be used to design and tune the method
    evaluation    may be used to measure a finished method; never to train anything shipped
Every dataset here is real consumer data ("real"), never derived or synthetic.
"""
from __future__ import annotations

import hashlib
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "data" / "raw"
OUT = ROOT / "data" / "MANIFEST.json"
CAP_BYTES = 3 * 1024 ** 3

MENDELEY_NOTE = ("Record licence is CC BY 4.0, but the hosting site's footer reserves text-and-data-mining and "
                 "AI-training rights, so this study treats it as evaluation-only.")

CARDS = [
    {"id": "cran_sensominer", "dir": "cran/SensoMineR", "files": ["SensoMineR_1.28.tar.gz"],
     "title": "SensoMineR 1.28 package data: fruit-juice blends (16 x 100 consumers) and chocolates (6 x 222)",
     "category": "non-alcoholic drink; food", "source": "https://cran.r-project.org/package=SensoMineR",
     "licence": "GPL (>= 2)", "licence_class": "open", "allowed_use": "development",
     "used_in": ["cocktail", "chocolate"]},
    {"id": "cran_lmertest", "dir": "cran/lmerTest", "files": ["lmerTest_3.2-1.tar.gz"],
     "title": "lmerTest 3.2-1 package data: carrots (12 x 103 consumers) and ham tasted twice (4 x 81)",
     "category": "food", "source": "https://cran.r-project.org/package=lmerTest",
     "licence": "GPL (>= 2)", "licence_class": "open", "allowed_use": "development", "used_in": ["carrot", "ham"]},
    {"id": "cran_clustvarlv", "dir": "cran/ClustVarLV", "files": ["ClustVarLV_2.1.1.tar.gz"],
     "title": "ClustVarLV 2.1.1 package data: apples (12 x 60 consumers)",
     "category": "food", "source": "https://cran.r-project.org/package=ClustVarLV",
     "licence": "GPL-3", "licence_class": "open", "allowed_use": "development", "used_in": ["apple"]},
    {"id": "cran_cata", "dir": "cran/cata", "files": ["cata_0.1.2.0.tar.gz"],
     "title": "cata 0.1.2.0 package data: breads (6 x 161 consumers) with each person's stated ideal",
     "category": "food", "source": "https://cran.r-project.org/package=cata",
     "licence": "GPL (>= 2)", "licence_class": "open", "allowed_use": "development", "used_in": ["bread"]},
    {"id": "tidytuesday_coffee", "dir": "tidytuesday_coffee", "files": ["coffee_survey.csv", "readme.md", "LICENSE"],
     "title": "Great American Coffee Taste Test, October 2023: about 3,700 people tasted the same four coffees blind",
     "category": "coffee", "source": "https://github.com/rfordatascience/tidytuesday (data/2024/2024-05-14)",
     "licence": "CC0 1.0 as redistributed; the original collector's own licence was not confirmed",
     "licence_class": "terms-limited", "allowed_use": "evaluation", "used_in": ["coffee4"]},
    {"id": "fivethirtyeight_foodworldcup", "dir": "fivethirtyeight_foodworldcup",
     "files": ["food-world-cup-data.csv", "README.md", "LICENSE"],
     "title": "Food World Cup survey: 1,372 people rated how much they like up to 40 national cuisines (recalled, not tasted)",
     "category": "food (cuisines)", "source": "https://github.com/fivethirtyeight/data (food-world-cup)",
     "licence": "CC BY 4.0", "licence_class": "open", "allowed_use": "development", "used_in": ["cuisine"]},
    {"id": "fivethirtyeight_candy", "dir": "fivethirtyeight_candy", "files": ["candy-data.csv", "README.md"],
     "title": "Candy power ranking: 85 candies, composition flags and share of 269,000 head-to-head matchups won",
     "category": "food (confectionery), item level only", "source": "https://github.com/fivethirtyeight/data (candy-power-ranking)",
     "licence": "CC BY 4.0", "licence_class": "open", "allowed_use": "development", "used_in": ["candy"]},
    {"id": "d4cs_beer", "dir": "d4cs_beer", "files": ["beerliking.rda", "beercata.rda", "beerdemo.rda", "LICENSE"],
     "title": "data4consumerscience package data: 6 beers x about 150 consumers with background questions",
     "category": "beer", "source": "https://github.com/mortenarendt/data4consumerscience",
     "licence": "MIT", "licence_class": "open", "allowed_use": "development", "used_in": ["beer"]},
    {"id": "zenodo_ucdavis_coffee", "dir": "zenodo_ucdavis_coffee", "files": ["cotter_dataset.csv", "README.txt"],
     "title": "Consumer preference data for black coffee: 118 consumers x 27 brews of one coffee, with brew measurements",
     "category": "coffee", "source": "https://zenodo.org/records/7542610", "doi": "10.25338/B8993H",
     "licence": "CC0 1.0", "licence_class": "open", "allowed_use": "development", "used_in": ["coffee27"]},
    {"id": "mendeley_bordeaux_rioja", "dir": "mendeley_bordeaux_rioja", "files": ["data.xlsx"],
     "title": "Bordeaux and Rioja red wines: 251 consumers x 4 wines, liking expected from the label and liking after tasting",
     "category": "wine", "source": "https://data.mendeley.com/datasets/f9wtj7s9b8/1", "doi": "10.17632/f9wtj7s9b8.1",
     "licence": "CC BY 4.0", "licence_class": "terms-limited", "allowed_use": "evaluation", "note": MENDELEY_NOTE,
     "used_in": ["wine"]},
    {"id": "mendeley_spirits_mexicali", "dir": "mendeley_spirits_mexicali",
     "files": ["hedonic_matrix.csv", "CATA_attributes_matrix.csv", "Description.txt", "dictionary.txt"],
     "title": "Distilled spirits tasted by 103 consumers in Mexicali (4 spirits)",
     "category": "spirits", "source": "https://data.mendeley.com/datasets/kwzrstb9fb/1", "doi": "10.17632/kwzrstb9fb.1",
     "licence": "CC BY 4.0", "licence_class": "terms-limited", "allowed_use": "evaluation", "note": MENDELEY_NOTE,
     "used_in": ["spirits"]},
    {"id": "mendeley_chuhai", "dir": "mendeley_chuhai", "files": ["data_paper.xlsx"],
     "title": "Canned lemon alcoholic drinks (chu-hai): about 190 consumers x 5 products, first sip and whole can",
     "category": "ready-to-drink cocktail", "source": "https://data.mendeley.com/datasets/729tsts8ng/2",
     "doi": "10.17632/729tsts8ng.2", "licence": "CC BY 4.0", "licence_class": "terms-limited",
     "allowed_use": "evaluation", "note": MENDELEY_NOTE, "used_in": ["rtd"]},
    {"id": "mendeley_multicategory", "dir": "mendeley_multicategory", "files": ["datapaper.xlsx"],
     "title": "Four product categories (chocolate, crisps, guacamole, iced tea), 16 products, about 430 consumers, each tasted twice",
     "category": "food; non-alcoholic drink", "source": "https://data.mendeley.com/datasets/fshtbhffth/2",
     "doi": "10.17632/fshtbhffth.2", "licence": "CC BY 4.0", "licence_class": "terms-limited",
     "allowed_use": "evaluation", "note": MENDELEY_NOTE, "used_in": ["multicat"]},
]

EXCLUDED = [
    {"source": "X-Wines and other corpora built from a wine-rating website", "reason":
        "ratings were scraped from a site whose terms forbid scraping and machine-learning use; not approved"},
    {"source": "BeerAdvocate, RateBeer, CellarTracker review dumps", "reason": "publishers issued takedown notices"},
    {"source": "Kaggle-hosted rating sets", "reason": "need a login; this study creates no accounts"},
    {"source": "UK Biobank food-liking questionnaire", "reason": "needs an approved application"},
    {"source": "Dryad file downloads", "reason": "the site's robots file disallows the download path"},
    {"source": "Liking Initiative open ratings", "reason": "tasting status unknown and no person-level questions"},
    {"source": "State alcohol-monopoly catalogue and weather-archive APIs named in earlier lab rulings",
     "reason": "standing founder ruling: never fetched"},
]


def _sha(p: Path) -> str:
    h = hashlib.sha256()
    with p.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def build() -> dict:
    cards, missing, carded_dirs = [], [], set()
    for c in CARDS:
        d = RAW / c["dir"]
        carded_dirs.add(c["dir"].split("/")[0])
        files = []
        for name in c["files"]:
            p = d / name
            if not p.exists():
                missing.append(str(p.relative_to(ROOT)))
                continue
            files.append({"path": str(p.relative_to(ROOT)), "bytes": p.stat().st_size, "sha256": _sha(p)})
        card = {k: v for k, v in c.items() if k not in ("dir", "files")}
        card.update({"truth_label": "real", "files": files})
        cards.append(card)
    uncarded = sorted(p.name for p in RAW.iterdir() if p.is_dir() and p.name not in carded_dirs)
    total = sum(p.stat().st_size for p in RAW.rglob("*") if p.is_file())
    return {"what": "Every dataset downloaded for the liking study, with licence and allowed use. Raw files are not committed.",
            "generated_by": "python3.11 -m likinglab.manifest", "cap_bytes": CAP_BYTES, "total_bytes_on_disk": total,
            "share_of_cap": round(total / CAP_BYTES, 5), "datasets": cards, "excluded_sources": EXCLUDED,
            "missing_files": missing, "uncarded_directories": uncarded}


def main(check: bool = False) -> int:
    m = build()
    if check:
        old = json.loads(OUT.read_text()) if OUT.exists() else {}
        want = {f["path"]: f["sha256"] for c in old.get("datasets", []) for f in c["files"]}
        have = {f["path"]: f["sha256"] for c in m["datasets"] for f in c["files"]}
        bad = sorted(k for k in want if have.get(k) != want[k])
        problems = bad + m["missing_files"] + m["uncarded_directories"]
        if m["total_bytes_on_disk"] > CAP_BYTES:
            problems.append("over the download cap")
        print("manifest check:", "ok" if not problems else f"FAILED {problems}")
        return 1 if problems else 0
    OUT.write_text(json.dumps(m, indent=1) + "\n")
    print(f"wrote {OUT}  ({len(m['datasets'])} datasets, {m['total_bytes_on_disk']:,} bytes, "
          f"missing {m['missing_files']}, uncarded {m['uncarded_directories']})")
    return 0


if __name__ == "__main__":
    sys.exit(main("--check" in sys.argv))
