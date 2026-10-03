"""The live basket-affinity gate, ported exactly (LAB-PROGRAM.md section 10.7, target I-1).

Ported from:
- apps/api-gateway/src/analytics/engine/association.ts  (pairAssociations, itemFrequencies)
- apps/api-gateway/src/analytics/engine/statistics.ts   (normalCdf, Abramowitz-Stegun 26.2.17)
- apps/api-gateway/src/analytics/insights/insight-generator.service.ts, the "Basket affinity." block
  (>= 10 transactions, minCount 3, maxPairs 3, first pair with lift > 1.3 and p < 0.1) and the
  transaction builder above it (every check with two or more item names).

`pair_associations` is the line-by-line port, in float arithmetic like the JS, with
the JS sort order (UTF-16 code units) and the JS tie order (Map insertion). Its
outputs are checked against the TypeScript itself: `python -m flavorlab gate-golden`
runs association.ts under Node and writes tests/fixtures/basket_gate_golden.json.

`Run` computes the same statistics for every pair at once, for the 1,000 re-deals;
tests check it against `pair_associations` on real re-deals. The candidate fixes
(BH, minimum support, hold-out) are measured here as candidates only; the product
rule is the founder's (LAB-PROGRAM.md 10.7).
"""

from __future__ import annotations

import math
from collections.abc import Iterable, Sequence

import numpy as np

REPO = __import__("pathlib").Path(__file__).resolve().parents[3]
TS_SOURCES = {
    "association": "apps/api-gateway/src/analytics/engine/association.ts",
    "statistics": "apps/api-gateway/src/analytics/engine/statistics.ts",
    "gate": "apps/api-gateway/src/analytics/insights/insight-generator.service.ts",
}
MIN_TRANSACTIONS, MIN_COUNT, MAX_PAIRS, LIFT, P = 10, 3, 3, 1.3, 0.1
SEP = "\0"  # association.ts joins and splits pair keys on a NUL byte


def normal_cdf(z: float) -> float:
    t = 1 / (1 + 0.2316419 * abs(z))
    d = 0.3989422804014327 * math.exp(-(z * z) / 2)
    p = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))))
    return 1 - p if z >= 0 else p


def js_sort_key(s: str) -> bytes:
    """Array.prototype.sort() with no comparator orders by UTF-16 code units."""
    return s.encode("utf-16-be")


def transactions_from_checks(checks: Iterable[dict]) -> list[list[str]]:
    """insight-generator.service.ts: item names per check, kept when there are two or more."""
    out = []
    for c in checks:
        items = c.get("items") if isinstance(c.get("items"), list) else []
        names = [str(it["name"]) for it in items if isinstance(it, dict) and it.get("name")]
        if len(names) >= 2:
            out.append(names)
    return out


def _p_value(chi2: float) -> float:
    return max(0.0, min(1.0, 2 * (1 - normal_cdf(math.sqrt(max(0.0, chi2))))))


def pair_associations(transactions: Sequence[Sequence[str]], min_count: int = 3, min_support: float = 0.0,
                      max_pairs: int | None = None) -> list[dict]:
    n = len(transactions)
    if n == 0:
        return []
    freq: dict[str, int] = {}
    for t in transactions:
        for item in dict.fromkeys(t):
            freq[item] = freq.get(item, 0) + 1
    pair_counts: dict[str, int] = {}
    for t in transactions:
        items = sorted(dict.fromkeys(t), key=js_sort_key)
        for i in range(len(items)):
            for j in range(i + 1, len(items)):
                key = f"{items[i]}{SEP}{items[j]}"
                pair_counts[key] = pair_counts.get(key, 0) + 1
    fn = float(n)
    out = []
    for key, both in pair_counts.items():
        if both < min_count:
            continue
        a, b = key.split(SEP)[:2]
        na, nb, fb = float(freq.get(a, 0)), float(freq.get(b, 0)), float(both)
        support = fb / fn
        if support < min_support:
            continue
        pa, pb = na / fn, nb / fn
        lift = support / (pa * pb) if pa > 0 and pb > 0 else 0.0
        a_only, b_only, neither = na - fb, nb - fb, fn - na - nb + fb
        diff = fb * neither - a_only * b_only
        num = fn * (diff * diff)
        den = na * (fn - na) * nb * (fn - nb)
        chi2 = num / den if den > 0 else 0.0
        out.append({"a": a, "b": b, "count": both, "support": support,
                    "confidenceAtoB": fb / na if na > 0 else 0.0, "confidenceBtoA": fb / nb if nb > 0 else 0.0,
                    "lift": lift, "chi2": chi2, "pValue": _p_value(chi2)})
    out.sort(key=lambda x: -x["lift"])  # stable, as V8's sort is
    return out[:max_pairs] if max_pairs else out


def gate(transactions: Sequence[Sequence[str]]) -> dict | None:
    """The shipped rule: the pair the insight would name, or None."""
    if len(transactions) < MIN_TRANSACTIONS:
        return None
    pairs = pair_associations(transactions, min_count=MIN_COUNT, max_pairs=MAX_PAIRS)
    return next((p for p in pairs if p["lift"] > LIFT and p["pValue"] < P), None)


# --- every pair at once, for the re-deals ------------------------------------------------

def _p_values(chi2: np.ndarray) -> np.ndarray:
    z = np.sqrt(np.maximum(0.0, chi2))
    t = 1 / (1 + 0.2316419 * np.abs(z))
    d = 0.3989422804014327 * np.exp(-(z * z) / 2)
    tail = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))))
    return np.clip(2 * (1 - (1 - tail)), 0.0, 1.0)


def bh_reject(p: np.ndarray, q: float) -> np.ndarray:
    """Benjamini-Hochberg step-up at level q; True where rejected."""
    m = len(p)
    if m == 0:
        return np.zeros(0, dtype=bool)
    order = np.argsort(p, kind="stable")
    passed = p[order] <= q * np.arange(1, m + 1) / m
    k = int(np.max(np.nonzero(passed)[0])) + 1 if passed.any() else 0
    out = np.zeros(m, dtype=bool)
    out[order[:k]] = True
    return out


class Run:
    """Pair statistics for one transaction list, every pair with count >= min_count at once."""

    def __init__(self, transactions: Sequence[Sequence[str]], min_count: int = MIN_COUNT):
        self.transactions = transactions
        self.names = sorted({x for t in transactions for x in t}, key=js_sort_key)
        idx = {x: i for i, x in enumerate(self.names)}
        self.X = np.zeros((len(transactions), len(self.names)))
        for r, t in enumerate(transactions):
            self.X[r, [idx[x] for x in set(t)]] = 1.0
        self.n = float(len(transactions))
        C = self.X.T @ self.X
        freq = np.diag(C)
        ia, ib = np.triu_indices(len(self.names), 1)
        both = C[ia, ib]
        keep = both >= min_count
        self.ia, self.ib, both = ia[keep], ib[keep], both[keep]
        na, nb, n = freq[self.ia], freq[self.ib], self.n
        self.na, self.nb, self.count = na, nb, both
        self.expected = na * nb / n  # E[both] under independence
        self.support = both / n
        self.lift = self.support / ((na / n) * (nb / n))
        diff = both * (n - na - nb + both) - (na - both) * (nb - both)
        den = na * (n - na) * nb * (n - nb)
        with np.errstate(divide="ignore", invalid="ignore"):
            self.chi2 = np.where(den > 0, n * (diff * diff) / den, 0.0)
        self.p = _p_values(self.chi2)

    def _first_tx(self, k: int) -> int:
        return int(np.argmax((self.X[:, self.ia[k]] * self.X[:, self.ib[k]]) > 0))

    def top(self, mask: np.ndarray | None = None, k: int = MAX_PAIRS) -> list[int]:
        """Indices of the top-k pairs by lift in pairAssociations' order (ties: first check, then key order)."""
        cand = np.flatnonzero(mask) if mask is not None else np.arange(len(self.lift))
        if len(cand) == 0:
            return []
        lifts = self.lift[cand]
        cut = np.sort(lifts)[-min(k, len(cand))]
        tied = cand[lifts >= cut]
        tied = sorted(tied, key=lambda j: (-self.lift[j], self._first_tx(j), self.ia[j], self.ib[j]))
        return [int(j) for j in tied[:k]]

    def pair(self, j: int) -> dict:
        return {"a": self.names[self.ia[j]], "b": self.names[self.ib[j]], "count": int(self.count[j]),
                "lift": float(self.lift[j]), "chi2": float(self.chi2[j]), "pValue": float(self.p[j])}

    def lookup(self, a: str, b: str) -> dict | None:
        try:
            i, k = sorted((self.names.index(a), self.names.index(b)))
        except ValueError:
            return None
        hit = np.flatnonzero((self.ia == i) & (self.ib == k))
        return self.pair(int(hit[0])) if len(hit) else None

    # the shipped rule and the candidate fixes
    def shipped(self, min_support: float = 0.0) -> dict | None:
        if self.n < MIN_TRANSACTIONS:
            return None
        mask = self.support >= min_support if min_support else None
        return next((self.pair(j) for j in self.top(mask) if self.lift[j] > LIFT and self.p[j] < P), None)

    def bh(self, q: float = 0.1) -> list[dict]:
        if self.n < MIN_TRANSACTIONS:
            return []
        rej = bh_reject(self.p, q) & (self.lift > LIFT)
        return [self.pair(int(j)) for j in np.flatnonzero(rej)]

    def qualifying(self) -> int:
        """Pairs anywhere in the list that pass lift > 1.3 and p < 0.1 (the gate looks at the top 3 only)."""
        return int(((self.lift > LIFT) & (self.p < P)).sum())


def holdout(train: Sequence[Sequence[str]], confirm: Sequence[Sequence[str]]) -> dict | None:
    """Candidate fix: the shipped gate on one half, kept only if the same pair passes on the other half."""
    hit = Run(train).shipped()
    if not hit:
        return None
    back = Run(confirm, min_count=1).lookup(hit["a"], hit["b"])
    return hit if back and back["lift"] > LIFT and back["pValue"] < P else None
