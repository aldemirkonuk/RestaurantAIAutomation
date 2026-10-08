"""evaluate(): the one door every scored number goes through.

The guard (LAB-PROGRAM.md section 3.1 item 2) runs before anything is opened or scored:
- test **labels** whose lineage holds a synthetic card, or an `llm` generator, are refused;
- a derived card in that lineage needs a validation report on disk;
- a card that is not in the registry is refused, since an unknown origin is not a clean one.
Test **features** of any origin are allowed, but the run record says which: a run that
used an LLM-written feature (`generator == "llm"`) is marked "LLM-assisted", and every
synthetic feature (LLM or simulator) is listed under `synthetic_features`.

Every record also carries an attestation (flavorlab/attest.py): code commit, input
shas, seed and library versions. A test partition is refused, before it is opened,
when the lab tree is dirty or an input is unpinned. The metric is computed before the test
is opened, so a metric that raises (an executor refusal, say) consumes nothing.

`instrument_test=True` admits synthetic labels for the instrument targets only
(I-1, I-2: does the harness itself work?). Those runs go to a separate table, so
a simulator number can never sit beside a real one.
"""

from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Callable, Sequence

from .attest import attest, code_state
from .provenance import LAB_ROOT, REGISTRY_PATH, DatasetCard, load_registry
from .testlog import LOG_PATH, open_test

RESULTS_DIR = LAB_ROOT / "results"
INSTRUMENT_TARGETS = ("I-1", "I-2")


class LabelOriginError(ValueError):
    pass


def lineage(card_id: str, cards: dict[str, DatasetCard]) -> list[DatasetCard]:
    seen: dict[str, DatasetCard] = {}
    stack = [card_id]
    while stack:
        cid = stack.pop()
        if cid in seen:
            continue
        if cid not in cards:
            raise LabelOriginError(f"{cid}: no dataset card, so its origin is unknown")
        seen[cid] = cards[cid]
        stack.extend(cards[cid].parents)
    return list(seen.values())


def _is_model_written(c: DatasetCard) -> bool:
    return c.origin == "synthetic" or c.generator == "llm"


def _is_llm_written(c: DatasetCard) -> bool:
    return c.generator == "llm"


def guard_test_labels(label_card: str, cards: dict[str, DatasetCard], *, instrument_test: bool = False,
                      root: Path = LAB_ROOT) -> None:
    for c in lineage(label_card, cards):
        if _is_model_written(c) and not instrument_test:
            raise LabelOriginError(f"{label_card}: lineage holds {c.dataset_id} ({c.origin}/{c.generator}); "
                                   "synthetic or model-written labels are never test truth")
        if c.origin == "derived" and not (c.validation and (root / c.validation).exists()):
            raise LabelOriginError(f"{label_card}: derived card {c.dataset_id} has no validation report on disk")


def evaluate(*, target: str, label_card: str, feature_cards: Sequence[str], y_true, y_pred,
             metric: Callable, split_id: str, split_sha256: str, partition: str, prereg: Path | None = None,
             instrument_test: bool = False, adaptive: bool = False, seed: int | None = None,
             registry: Path = REGISTRY_PATH, root: Path = LAB_ROOT, results_dir: Path = RESULTS_DIR,
             log_path: Path = LOG_PATH, code: Callable[[], dict] = code_state,
             input_files: Sequence[Path] = (), **open_kw) -> dict:
    if instrument_test and target not in INSTRUMENT_TARGETS:
        raise LabelOriginError(f"{target}: instrument_test is for {INSTRUMENT_TARGETS} only")
    cards = load_registry(registry)
    guard_test_labels(label_card, cards, instrument_test=instrument_test, root=root)
    feats = [c for f in feature_cards for c in lineage(f, cards)]
    llm_features = sorted({c.dataset_id for c in feats if _is_llm_written(c)})
    synthetic_features = sorted({c.dataset_id for c in feats if c.origin == "synthetic"})
    scored_test = partition == "test" and not instrument_test
    if scored_test and prereg is None:
        raise LabelOriginError(f"{target}: a test partition opens only under a pre-registration")
    attestation = attest([label_card, *feature_cards], cards, partition=partition, seed=seed,
                         instrument_test=instrument_test, code=code, files=input_files)
    value = metric(y_true, y_pred)  # before the open: a raise here leaves the test unopened
    opened = None
    if scored_test:
        opened = open_test(target, split_id, split_sha256, prereg, adaptive=adaptive, log_path=log_path, **open_kw)
    record = {"target": target, "label_card": label_card, "feature_cards": list(feature_cards),
              "llm_assisted": bool(llm_features), "llm_features": llm_features,
              "synthetic_features": synthetic_features, "at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
              "split_id": split_id, "split_sha256": split_sha256, "partition": partition,
              "value": value, "flag": opened["flag"] if opened else None,
              "instrument_test": instrument_test, **attestation}
    table = results_dir / ("instrument_runs.jsonl" if instrument_test else "runs.jsonl")
    table.parent.mkdir(parents=True, exist_ok=True)
    with open(table, "a") as fh:
        fh.write(json.dumps(record, sort_keys=True, default=float) + "\n")
    return record
