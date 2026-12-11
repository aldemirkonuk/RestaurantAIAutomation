"""One place that makes a shuffled-score floor comparable to the result it floors.

A floor drawn with fewer repeats than the result is noisier in the wrong direction and
reads as a stricter bar than it is. This module runs both sides with the SAME repeat
count, records it in the output, and refuses a floor whose count differs.
"""
from __future__ import annotations

import hashlib
import json
from typing import Callable

import numpy as np


def pair_set_hash(pairs) -> str:
    """Order-free fingerprint of the (person, item_a, item_b) pairs a score was computed on."""
    rows = sorted(tuple(map(str, p)) for p in pairs)
    return hashlib.sha256(json.dumps(rows).encode()).hexdigest()[:16]


def assert_equal_repeats(result: dict, floor: dict) -> None:
    r, f = result.get("repeats"), floor.get("repeats_per_shuffle")
    if r is None or f is None or r != f:
        raise ValueError(f"floor repeats {f} != result repeats {r}: floor is not comparable")
    if result.get("pair_set") != floor.get("pair_set"):
        raise ValueError("floor was scored on a different pair set than the result")


def run_with_floor(score: Callable[[np.ndarray, int, int], tuple[float, str]], Y: np.ndarray,
                   shuffle: Callable[[np.ndarray, np.random.Generator], np.ndarray],
                   n_shuffles: int = 100, reps: int = 4, seed: int = 7) -> dict:
    """score(Y, reps, seed) -> (value, pair_set_hash). Same `reps` on result and every shuffle."""
    val, ph = score(Y, reps, seed)
    result = {"value": float(val), "repeats": reps, "pair_set": ph}
    rng = np.random.default_rng(seed)
    vals = []
    for i in range(n_shuffles):
        v, p = score(shuffle(Y, rng), reps, 1000 + i)
        if p != ph:
            raise ValueError("shuffled run scored a different pair set")
        vals.append(v)
    g = np.asarray(vals, dtype=float)
    floor = {"_floor": True, "repeats_per_shuffle": reps, "pair_set": ph, "n_shuffles": n_shuffles,
             "mean": float(g.mean()), "sd": float(g.std(ddof=1)), "q975": float(np.quantile(g, 0.975)), "max": float(g.max())}
    assert_equal_repeats(result, floor)
    return {"result": result, "floor": floor}


def run_with_floor_multi(score: Callable[[np.ndarray, int, int], tuple[dict, str]], Y: np.ndarray,
                         shuffle: Callable[[np.ndarray, np.random.Generator], np.ndarray],
                         n_shuffles: int = 100, reps: int = 4, seed: int = 7) -> dict:
    """As run_with_floor, for a score that returns several named values at once (one pipeline run
    scores every block). Returns {"result": {name: value, "repeats", "pair_set"}, "floors": {name: floor}}."""
    vals, ph = score(Y, reps, seed)
    result = {"value": {k: float(v) for k, v in vals.items()}, "repeats": reps, "pair_set": ph}
    rng = np.random.default_rng(seed)
    draws: dict[str, list[float]] = {k: [] for k in vals}
    for i in range(n_shuffles):
        v, p = score(shuffle(Y, rng), reps, 1000 + i)
        if p != ph:
            raise ValueError("shuffled run scored a different pair set")
        for k in draws:
            draws[k].append(float(v[k]))
    floors = {}
    for k, d in draws.items():
        g = np.asarray(d)
        floors[k] = {"_floor": True, "repeats_per_shuffle": reps, "pair_set": ph, "n_shuffles": n_shuffles,
                     "mean": float(g.mean()), "sd": float(g.std(ddof=1)), "q975": float(np.quantile(g, 0.975)),
                     "max": float(g.max()), "min": float(g.min())}
        assert_equal_repeats(result, floors[k])
    return {"result": result, "floors": floors}


def design_hash(*spec) -> str:
    """The pairs a repeat scores are drawn at random each repeat, so the realised pairs differ between
    a result and its shuffles. The pair set recorded is therefore the scoring DESIGN (data shape, model,
    base, question count, targets per split), which both sides share by construction."""
    return pair_set_hash([spec])
