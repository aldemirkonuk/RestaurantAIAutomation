"""Dataset cards: where every dataset came from, under which licence.

The lab's first rule is that nothing synthetic or model-written is ever
presented as real. A card makes that checkable: every processed dataset has a
card in data/REGISTRY.json, and `check_registry()` fails when a card is
missing a field, or when a dataset's origin and generator contradict.
"""

from __future__ import annotations

import hashlib
import json
from dataclasses import asdict, dataclass, field
from pathlib import Path

LAB_ROOT = Path(__file__).resolve().parent.parent
REGISTRY_PATH = LAB_ROOT / "data" / "REGISTRY.json"

ORIGINS = ("real", "derived", "synthetic")

# How the values were produced. "real" data must be produced by a measuring or
# publishing process; "synthetic" data by a generator we (or a model) ran.
GENERATORS = {
    "real": {"panel", "lab_measurement", "published_review", "published_table", "consumer_ratings", "observed_sales"},
    "derived": {"transformation", "extraction"},
    "synthetic": {"llm", "template", "simulator", "rules"},
}

# What the licence allows. Every source is allowed in the lab (founder,
# 2026-10-02), but a model trained on a non_commercial source carries that
# class forward so it can never ship into the product without a decision.
LICENCE_CLASSES = ("open", "share_alike", "non_commercial", "no_grant", "unknown", "internal")


@dataclass
class DatasetCard:
    dataset_id: str
    title: str
    origin: str
    generator: str
    source: str
    licence: str
    licence_class: str
    version: str
    n_records: int | None = None
    sha256: str | None = None
    seed: int | None = None
    parents: list[str] = field(default_factory=list)
    notes: str = ""
    # A derived dataset may serve as test labels only once a validation report
    # exists (path relative to LAB_ROOT); evaluation.guard_test_labels checks it.
    validation: str | None = None

    def validate(self) -> None:
        if self.origin not in ORIGINS:
            raise ValueError(f"{self.dataset_id}: origin {self.origin!r} not in {ORIGINS}")
        if self.generator not in GENERATORS[self.origin]:
            raise ValueError(
                f"{self.dataset_id}: generator {self.generator!r} cannot produce {self.origin!r} data; "
                f"allowed: {sorted(GENERATORS[self.origin])}"
            )
        if self.licence_class not in LICENCE_CLASSES:
            raise ValueError(f"{self.dataset_id}: licence_class {self.licence_class!r} not in {LICENCE_CLASSES}")
        if self.origin == "synthetic" and self.generator == "simulator" and self.seed is None:
            raise ValueError(f"{self.dataset_id}: a simulator dataset must record its seed")
        if self.origin == "derived" and not self.parents:
            raise ValueError(f"{self.dataset_id}: a derived dataset must name its parents")


def sha256_of(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def load_registry(path: Path = REGISTRY_PATH) -> dict[str, DatasetCard]:
    if not path.exists():
        return {}
    raw = json.loads(path.read_text())
    return {c["dataset_id"]: DatasetCard(**c) for c in raw["datasets"]}


def save_registry(cards: dict[str, DatasetCard], path: Path = REGISTRY_PATH) -> None:
    for c in cards.values():
        c.validate()
    body = {"datasets": [asdict(cards[k]) for k in sorted(cards)]}
    path.write_text(json.dumps(body, indent=2, ensure_ascii=False) + "\n")


def upsert(card: DatasetCard, path: Path = REGISTRY_PATH) -> None:
    card.validate()
    cards = load_registry(path)
    cards[card.dataset_id] = card
    save_registry(cards, path)


def check_registry(path: Path = REGISTRY_PATH) -> list[str]:
    """Return a list of problems; empty means the registry is sound."""
    problems: list[str] = []
    cards = load_registry(path)
    for c in cards.values():
        try:
            c.validate()
        except ValueError as e:
            problems.append(str(e))
        for p in c.parents:
            if p not in cards:
                problems.append(f"{c.dataset_id}: parent {p!r} has no card")
            elif c.origin in ("real", "derived") and cards[p].origin == "synthetic":
                # Transforming model output does not make it real: anything built
                # from a synthetic parent stays synthetic.
                problems.append(f"{c.dataset_id}: claims {c.origin!r} but parent {p!r} is synthetic")
    return problems
