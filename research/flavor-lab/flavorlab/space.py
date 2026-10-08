"""The shared flavor space: one vector shape for every drink and every dish.

This module is the lab's contract. Change it only through a proposal in
/Users/aldemirkonuk/Projects/shared/PROPOSALS.md, and bump SCHEMA_VERSION when
you do, because every processed dataset records the version it was built with.

Every scalar value is on 0..1 and carries a confidence on 0..1 and a basis
(PROP-003, ADR 0263 ruling 17). The basis says why the cell holds what it holds:
`val:<method>@<n>` names the mapping that produced a value; `unknown:<reason>`
says why there is none. A value of None means "not known", which is different
from 0.0 ("asserted absent by the source"). Wine fat, salt, umami, pungency and
bitterness are None with `unknown:not_assessed`: the wine module has no field
for them, and the lab does not write a zero it cannot source.

Origin (real / derived / synthetic) lives on the dataset card only. A vector has
exactly one origin, its card's, so no basis may carry an origin token.

Astringency is the tannin component only: acid astringency is not represented,
so any comparison with a gold astringency score must be stratified by colour
and acidity.

Aroma weights are not under the scalar invariant: an aroma 0.0 means "not
mentioned or not matched"; read it with `aroma_conf` (PROP-001, schema 1.2.0).
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Mapping

from .provenance import GENERATORS, ORIGINS

SCHEMA_VERSION = "1.1.0"

# PROP-002: bitterness_tannin and heat_spice were split in place.
SCALAR_DIMS: tuple[str, ...] = (
    "acidity",
    "sweetness",
    "bitterness",
    "astringency",
    "fat",
    "salt",
    "umami",
    "body",
    "intensity",
    "alcohol_warmth",
    "pungency",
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

# Precedence order: when several apply, the earlier reason is the one recorded.
# Each is a pure function of the adapter's inputs (ABSENT-DIMS-RECHECK §3.3):
#   not_assessed       the dim is in the adapter's static NOT_ASSESSED set; first,
#                      so ruling 17 holds on every item and the reason is constant
#                      per (adapter, dim)
#   generator_unknown  the generator said it did not know the item (base conf 0)
#   not_extracted      the field is missing, None or blank
#   unmapped           a value is present but outside the vocabulary or range
UNKNOWN_REASONS: tuple[str, ...] = ("not_assessed", "generator_unknown", "not_extracted", "unmapped")

# Matched with fullmatch: `$` with match() would accept a trailing newline.
BASIS_RE = re.compile(
    r"val:[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)*@[1-9][0-9]*"
    r"|unknown:(?:" + "|".join(UNKNOWN_REASONS) + r")"
)
# Held for a structural-rule state and a censored-value state; neither has an
# accepted proposal, so every reader rejects them (ABSENT-DIMS-RECHECK §3.3).
RESERVED_PREFIXES: tuple[str, ...] = ("rule:", "censored:")

# Every other dim is a unitless 0..1 map position.
DIM_UNITS: Mapping[str, str] = {"alcohol_warmth": "ethanol volume fraction v/v (label % vol / 100)"}

# Older records stay readable only from the commit that wrote them.
READABLE_AT: Mapping[str, str] = {"1.0.0": "bf111eab2"}


def unknown(reason: str) -> str:
    if reason not in UNKNOWN_REASONS:
        raise ValueError(f"unknown reason {reason!r} is not one of {UNKNOWN_REASONS}")
    return f"unknown:{reason}"


def check_basis(name: str, basis: object) -> str:
    """Return "val" or "unknown" for a legal basis string; raise on anything else."""
    if not isinstance(basis, str):
        raise ValueError(f"{name}_basis={basis!r} is not a string")
    for p in RESERVED_PREFIXES:
        if basis.startswith(p):
            raise ValueError(f"{name}_basis={basis!r}: {p!r} is reserved: needs an accepted proposal")
    if not BASIS_RE.fullmatch(basis):
        raise ValueError(f"{name}_basis={basis!r} is not val:<method>@<n> or unknown:<{'|'.join(UNKNOWN_REASONS)}>")
    return basis.split(":", 1)[0]


def alcohol_warmth_from_abv(abv_pct: object) -> float | None:
    """Stimulus scale, not a perceptual estimate: ethanol volume fraction (ABV % v/v / 100).

    ADR 0263 ruling 18. Monotone, no free parameter: 0 -> 0.0, 13.5 -> 0.135,
    100 -> 1.0. Every item kind calls this one function. Any distance over the
    space must normalise this dim by its own scale (wine spans ~0.0114 SD).
    """
    if isinstance(abv_pct, bool):  # float(True) is 1.0: a flag, not an ABV
        return None
    try:
        a = float(abv_pct)  # type: ignore[arg-type]
    except (TypeError, ValueError):
        return None
    if a != a or a < 0 or a > 100:  # NaN or out of range
        return None
    return round(a / 100.0, 4)


def _check_unit(name: str, x: float | None) -> None:
    if x is None:
        return
    if not (0.0 <= float(x) <= 1.0):
        raise ValueError(f"{name}={x!r} is outside 0..1")


@dataclass(frozen=True)
class FlavorVector:
    """One item in the shared flavor space.

    `values[d]`, `conf[d]` and `basis[d]` exist for every scalar dimension.
    `aromas[f]` is a presence weight per aroma family (0 = not detected, 1 = the
    item's most prominent family), and `aroma_conf` is one confidence for the
    whole aroma block. `provenance` names the dataset card the vector was built
    from, with that card's origin and generator.
    """

    item_id: str
    item_kind: str
    values: Mapping[str, float | None]
    conf: Mapping[str, float]
    basis: Mapping[str, str]
    aromas: Mapping[str, float]
    aroma_conf: float
    provenance: Mapping[str, str]
    schema_version: str = SCHEMA_VERSION
    extras: Mapping[str, object] = field(default_factory=dict)

    def __post_init__(self) -> None:
        if self.schema_version != SCHEMA_VERSION:
            raise ValueError(f"schema_version {self.schema_version!r} is not {SCHEMA_VERSION}; rebuild the vector")
        if self.item_kind not in ITEM_KINDS:
            raise ValueError(f"unknown item_kind {self.item_kind!r}")
        for name, block in (("values", self.values), ("conf", self.conf), ("basis", self.basis)):
            if set(block) != set(SCALAR_DIMS):
                missing = sorted(set(SCALAR_DIMS) - set(block))
                raise ValueError(f"{name} must have exactly {SCALAR_DIMS}; missing {missing}")
        if set(self.aromas) != set(AROMA_FAMILIES):
            raise ValueError(f"aromas must have exactly {AROMA_FAMILIES}")
        for d in SCALAR_DIMS:
            v, c = self.values[d], self.conf[d]
            _check_unit(d, v)
            _check_unit(f"{d}_conf", c)
            if v is None and c != 0.0:
                raise ValueError(f"{d} is None but its conf is {c}; unknown means conf 0 (ruling 7)")
            state = check_basis(d, self.basis[d])
            if state == "unknown" and v is not None:
                raise ValueError(f"{d}={v!r} has basis {self.basis[d]!r}; an unknown cell holds no value")
            if state == "val" and (v is None or not 0.0 < c <= 1.0):
                raise ValueError(f"{d} has basis {self.basis[d]!r} but value {v!r}, conf {c}; "
                                 "a valued cell needs a value and 0 < conf <= 1")
        for f in AROMA_FAMILIES:
            _check_unit(f"aroma {f}", self.aromas[f])
        _check_unit("aroma_conf", self.aroma_conf)
        for key in ("dataset_id", "origin", "generator"):
            if key not in self.provenance:
                raise ValueError(f"provenance needs {key!r}")
        origin, gen = self.provenance["origin"], self.provenance["generator"]
        if origin not in ORIGINS:
            raise ValueError(f"origin {origin!r} is not one of {ORIGINS}")
        if gen not in GENERATORS[origin]:
            raise ValueError(f"generator {gen!r} cannot produce {origin!r} data; allowed: {sorted(GENERATORS[origin])}")

    def to_record(self) -> dict:
        rec: dict = {
            "item_id": self.item_id,
            "item_kind": self.item_kind,
            "schema_version": self.schema_version,
        }
        for d in SCALAR_DIMS:
            rec[d] = self.values[d]
            rec[f"{d}_conf"] = self.conf[d]
            rec[f"{d}_basis"] = self.basis[d]
        for f in AROMA_FAMILIES:
            rec[f"aroma_{f}"] = self.aromas[f]
        rec["aroma_conf"] = self.aroma_conf
        rec["provenance"] = dict(self.provenance)
        if self.extras:
            rec["extras"] = dict(self.extras)
        return rec

    @classmethod
    def from_record(cls, rec: Mapping) -> "FlavorVector":
        version = rec.get("schema_version")
        if version != SCHEMA_VERSION:
            at = READABLE_AT.get(str(version))
            hint = f"; read it at commit {at}" if at else ""
            raise ValueError(f"record {rec.get('item_id')!r} has schema_version {version!r}, not {SCHEMA_VERSION}{hint}")
        missing = [f"{d}_basis" for d in SCALAR_DIMS if f"{d}_basis" not in rec]
        if missing:
            raise ValueError(f"record {rec.get('item_id')!r} has no {missing}")
        return cls(
            item_id=rec["item_id"],
            item_kind=rec["item_kind"],
            values={d: rec[d] for d in SCALAR_DIMS},
            conf={d: rec[f"{d}_conf"] for d in SCALAR_DIMS},
            basis={d: rec[f"{d}_basis"] for d in SCALAR_DIMS},
            aromas={f: rec[f"aroma_{f}"] for f in AROMA_FAMILIES},
            aroma_conf=rec["aroma_conf"],
            provenance=rec["provenance"],
            schema_version=version,
            extras=rec.get("extras", {}),
        )


def record_keys() -> tuple[str, ...]:
    """The flat record's keys, in order (extras optional)."""
    keys = ["item_id", "item_kind", "schema_version"]
    for d in SCALAR_DIMS:
        keys += [d, f"{d}_conf", f"{d}_basis"]
    keys += [f"aroma_{f}" for f in AROMA_FAMILIES] + ["aroma_conf", "provenance", "extras"]
    return tuple(keys)


# A dim or family whose flattened name collides with another key would overwrite it silently.
assert len(set(record_keys())) == len(record_keys()), "flattened record keys collide"


def empty_aromas() -> dict[str, float]:
    return {f: 0.0 for f in AROMA_FAMILIES}
