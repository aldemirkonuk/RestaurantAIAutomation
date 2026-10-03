"""The shared flavor space: one vector shape for every drink and every dish.

This module is the lab's contract. Change it only through a proposal in
/Users/aldemirkonuk/Projects/shared/PROPOSALS.md, and bump SCHEMA_VERSION when
you do, because every processed dataset records the version it was built with.

Every value is on 0..1 and carries a confidence on 0..1. A value of None means
"not known", which is different from 0.0 ("known to be absent"). Wine fat is
0.0, not None: wine holds no fat. A wine's umami is None: nothing we hold
measures it.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Mapping

SCHEMA_VERSION = "1.0.0"

SCALAR_DIMS: tuple[str, ...] = (
    "acidity",
    "sweetness",
    "bitterness_tannin",
    "fat",
    "salt",
    "umami",
    "body",
    "intensity",
    "heat_spice",
)

AROMA_FAMILIES: tuple[str, ...] = (
    "fruit_red",
    "fruit_black",
    "fruit_citrus",
    "fruit_tropical",
    "fruit_stone",
    "floral",
    "herbal",
    "spice",
    "earthy",
    "oak_toast",
    "savory",
)

ITEM_KINDS: tuple[str, ...] = (
    "wine",
    "beer",
    "spirit",
    "cocktail",
    "sake",
    "cider",
    "non_alcoholic",
    "dish",
    "ingredient",
)


def _check_unit(name: str, x: float | None) -> None:
    if x is None:
        return
    if not (0.0 <= float(x) <= 1.0):
        raise ValueError(f"{name}={x!r} is outside 0..1")


@dataclass(frozen=True)
class FlavorVector:
    """One item in the shared flavor space.

    `values[d]` and `conf[d]` exist for every scalar dimension. `aromas[f]` is a
    presence weight per aroma family (0 = not detected, 1 = the item's most
    prominent family), and `aroma_conf` is one confidence for the whole aroma
    block. `provenance` names the dataset card the vector was built from.
    """

    item_id: str
    item_kind: str
    values: Mapping[str, float | None]
    conf: Mapping[str, float]
    aromas: Mapping[str, float]
    aroma_conf: float
    provenance: Mapping[str, str]
    schema_version: str = SCHEMA_VERSION
    extras: Mapping[str, object] = field(default_factory=dict)

    def __post_init__(self) -> None:
        if self.item_kind not in ITEM_KINDS:
            raise ValueError(f"unknown item_kind {self.item_kind!r}")
        if set(self.values) != set(SCALAR_DIMS):
            raise ValueError(f"values must have exactly {SCALAR_DIMS}")
        if set(self.conf) != set(SCALAR_DIMS):
            raise ValueError(f"conf must have exactly {SCALAR_DIMS}")
        if set(self.aromas) != set(AROMA_FAMILIES):
            raise ValueError(f"aromas must have exactly {AROMA_FAMILIES}")
        for d in SCALAR_DIMS:
            _check_unit(d, self.values[d])
            _check_unit(f"{d}_conf", self.conf[d])
            if self.values[d] is None and self.conf[d] != 0.0:
                raise ValueError(f"{d} is None but its conf is {self.conf[d]}; unknown means conf 0")
        for f in AROMA_FAMILIES:
            _check_unit(f"aroma {f}", self.aromas[f])
        _check_unit("aroma_conf", self.aroma_conf)
        for key in ("dataset_id", "origin"):
            if key not in self.provenance:
                raise ValueError(f"provenance needs {key!r}")
        if self.provenance["origin"] not in ("real", "derived", "synthetic"):
            raise ValueError(f"origin {self.provenance['origin']!r} is not real/derived/synthetic")

    def to_record(self) -> dict:
        rec: dict = {
            "item_id": self.item_id,
            "item_kind": self.item_kind,
            "schema_version": self.schema_version,
        }
        for d in SCALAR_DIMS:
            rec[d] = self.values[d]
            rec[f"{d}_conf"] = self.conf[d]
        for f in AROMA_FAMILIES:
            rec[f"aroma_{f}"] = self.aromas[f]
        rec["aroma_conf"] = self.aroma_conf
        rec["provenance"] = dict(self.provenance)
        if self.extras:
            rec["extras"] = dict(self.extras)
        return rec

    @classmethod
    def from_record(cls, rec: Mapping) -> "FlavorVector":
        return cls(
            item_id=rec["item_id"],
            item_kind=rec["item_kind"],
            values={d: rec[d] for d in SCALAR_DIMS},
            conf={d: rec[f"{d}_conf"] for d in SCALAR_DIMS},
            aromas={f: rec[f"aroma_{f}"] for f in AROMA_FAMILIES},
            aroma_conf=rec["aroma_conf"],
            provenance=rec["provenance"],
            schema_version=rec.get("schema_version", SCHEMA_VERSION),
            extras=rec.get("extras", {}),
        )


def empty_aromas() -> dict[str, float]:
    return {f: 0.0 for f in AROMA_FAMILIES}
