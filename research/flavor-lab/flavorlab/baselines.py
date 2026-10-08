"""The baseline ladder for M1's trait fields (LAB-PROGRAM.md sections 3.2 and 10.4).

L0  overall majority.
L0t majority within wine type.
L1  grape x type lookup, shrunk to the type distribution by a pseudo-count alpha
    (empirical Bayes in the Dirichlet sense); a wine whose grape is hidden or
    unseen falls back to its type.
L-title (F1 only) a frozen regex over the title. A term printed in Regulation
    (EU) 2019/33 Annex III Part B (PART_B_CELLS, as read from the page) maps to
    its legal meaning; any other sweetness term maps to its training-fold
    majority when it occurs on >= 3 training rows and is otherwise unused.
    Phrases match longest first, so "off dry" is never read as "dry". A title
    with no usable term takes the dev-best non-title variant. Titles are
    visible under every condition.

Balanced accuracy rewards minority-class recall, which a plain argmax under
class imbalance rarely earns. So L0t and L1 are also offered with the
"balanced" decision rule (argmax of posterior / class prior), the rule that
maximises balanced accuracy for a calibrated posterior. Offering it makes the
baseline stronger, which can only make P8's claim harder to earn.

Everything here is fitted and selected on dev, by producer-grouped
cross-validation inside dev. Test is never read.
"""

from __future__ import annotations

import re
import unicodedata
from collections import Counter, defaultdict

import numpy as np
import pandas as pd
from sklearn.metrics import balanced_accuracy_score
from sklearn.model_selection import GroupKFold

from .wfc import F1_SCORED

ALPHAS = (1, 3, 10, 30)
N_BOOT = 1000
TITLE_MIN_ROWS = 3

# Annex III Part B, the four term cells verbatim from legislation.gov.uk/eur/2019/33/annex/III/adopted
# (curl, HTTP 200, 35,572 bytes, sha256 7069705e..., fetched 2026-10-03T15:55:34Z), in page order. The
# page prints each cell as one comma-separated list with no language labels, so no term is attributed
# to a language here. Kept as printed: repeats ("seco", "sec", "dulce"), the sweet cell's closing full
# stop (dropped only when splitting) and the spelling "asciuttto", so a title spelled "asciutto" gets no
# legal reading. Nothing is filled from memory: the dry cell prints 20 terms and the other cells 22, and
# no missing term is supplied. Seven terms of an earlier draft that are not on the page (xott, medju
# xott, medju ħelu, torr, torrt, suess, asciutto) are gone. _fold makes "süß" match the printed "süss".
PART_B_CELLS = {
    "dry": "сухо, seco, suché, tør, trocken, kuiv, ξηρός, dry, sec, secco, asciuttto, sausais, sausas, "
           "száraz, droog, wytrawne, seco, sec, suho, kuiva",
    "medium dry": "полусухо, semiseco, polosuché, halvtør, halbtrocken, poolkuiv, ημίξηρος, medium dry, "
                  "demi-sec, abboccato, pussausais, pusiau sausas, félszáraz, halfdroog, półwytrawne, meio "
                  "seco, adamado, demisec, polsuho, puolikuiva, halvtorrt, polusuho",
    "medium sweet": "полусладко, semidulce, polosladké, halvsød, lieblich, poolmagus, ημίγλυκος, medium, "
                    "medium sweet, moelleux, amabile, pussaldais, pusiau saldus, félédes, halfzoet, "
                    "półsłodkie, meio doce, demidulce, polsladko, puolimakea, halvsött, poluslatko",
    "sweet": "сладко, dulce, sladké, sød, süss, magus, γλυκός, sweet, doux, dolce, saldais, saldus, édes, "
             "ħelu, zoet, słodkie, doce, dulce, sladko, makea, sött, slatko.",
}
PART_B_TERMS = {band: tuple(t.strip() for t in cell.rstrip(".").split(",")) for band, cell in PART_B_CELLS.items()}
# Spellings not printed on the page, each read as the printed term it spells. Declared 2026-10-03 (F1 v2
# audit, D1): "semi seco" is the Spanish medium-dry term printed as "semiseco".
PART_B_SPELLINGS = {"semi seco": "semiseco"}
# Sweetness words with no Part B meaning; each maps to its training-fold majority when it occurs on
# >= TITLE_MIN_ROWS training rows and is otherwise unused.
OTHER_TITLE_TERMS = ("kabinett", "spätlese", "auslese", "beerenauslese", "trockenbeerenauslese", "eiswein",
                     "icewine", "ice wine", "feinherb", "halbsüß", "off dry", "semi dry", "semi sweet",
                     "late harvest", "vendanges tardives", "vendemmia tardiva", "sélection de grains nobles",
                     "passito", "recioto", "liquoreux", "botrytis", "noble rot", "naturally sweet", "dolce naturale",
                     "szamorodni", "aszú")
# Both lists are static constants, not fitted to dev. Measured 2026-10-03 on dev rows only: of the 176
# dev still rows with an F1 label, 7 titles carry a Part B term (trocken 5, secco 1, semiseco 1) and 2
# another term (feinherb, spätlese); over all 293 dev rows a Part B term fires on 23 titles, 16 of them
# sparkling or dessert rows, which have no F1 label.


def _fold(text: str) -> str:
    """Casefold, drop accents, and turn every non-word run into one space."""
    t = "".join(ch for ch in unicodedata.normalize("NFKD", str(text).casefold()) if not unicodedata.combining(ch))
    return " ".join(re.findall(r"\w+", t))


def _alternation(terms) -> re.Pattern:
    alts = sorted({_fold(t) for t in terms}, key=len, reverse=True)
    return re.compile(r"\b(" + "|".join(re.escape(a) for a in alts) + r")\b")


LEGAL_TITLE = {_fold(t): F1_SCORED[band] for band, ts in PART_B_TERMS.items() for t in ts}
LEGAL_TITLE.update({_fold(v): LEGAL_TITLE[_fold(t)] for v, t in PART_B_SPELLINGS.items()})
OTHER_TITLE = frozenset(_fold(t) for t in OTHER_TITLE_TERMS)
assert not OTHER_TITLE & set(LEGAL_TITLE), "a term cannot be both legal and other"
# One alternation over both sets, longest phrase first, so "off dry" and "semi seco" are read whole and
# never as the legal "dry" or "seco" inside them.
_TERM_RE = _alternation(set(LEGAL_TITLE) | OTHER_TITLE)


def title_terms(title: str) -> tuple[str | None, list[str]]:
    """(the leftmost Part B term's scored class, the other sweetness terms in title order).

    Terms are matched longest first in a single scan, so a phrase is never split into a shorter term.
    """
    hits = _TERM_RE.findall(_fold(title))
    legal = next((LEGAL_TITLE[h] for h in hits if h in LEGAL_TITLE), None)
    return legal, [h for h in hits if h not in LEGAL_TITLE]


class TitleRung:
    """L-title, fitted on (title, y): Part B terms are fixed; other terms map to their majority."""

    def __init__(self, titles, y, min_rows: int = TITLE_MIN_ROWS):
        seen: dict[str, Counter] = defaultdict(Counter)
        for title, c in zip(titles, y):
            for term in set(title_terms(title)[1]):
                seen[term][c] += 1
        self.other = {term: max(sorted(c), key=lambda k: c[k]) for term, c in sorted(seen.items())
                      if sum(c.values()) >= min_rows}

    def predict_one(self, title: str) -> str | None:
        legal, others = title_terms(title)
        if legal:
            return legal
        return next((self.other[t] for t in others if t in self.other), None)

    def predict(self, titles) -> list:
        return [self.predict_one(t) for t in titles]


def _dist(labels, classes, smooth: float = 0.0) -> np.ndarray:
    c = Counter(labels)
    v = np.array([c[k] + smooth for k in classes], dtype=float)
    return v / v.sum() if v.sum() else np.full(len(classes), 1 / len(classes))


class Ladder:
    """Fit once on (type, grape, y); predict with any rung and decision rule."""

    def __init__(self, types: pd.Series, grapes: pd.Series, y: pd.Series):
        self.classes = sorted(y.unique())
        self.prior = _dist(y, self.classes)
        self.by_type = {t: _dist(y[types == t], self.classes, smooth=1.0) for t in types.unique()}
        self.counts: dict[tuple, Counter] = defaultdict(Counter)
        for t, g, c in zip(types, grapes, y):
            if g:
                self.counts[(t, g)][c] += 1

    def posterior(self, rung: str, t: str, g: str | None, alpha: float = 10) -> np.ndarray:
        if rung == "L0":
            return self.prior
        base = self.by_type.get(t, self.prior)
        if rung == "L0t" or not g or (t, g) not in self.counts:
            return base
        c = self.counts[(t, g)]
        n = sum(c.values())
        return (np.array([c[k] for k in self.classes]) + alpha * base) / (n + alpha)

    def predict(self, rung: str, types, grapes, rule: str = "argmax", alpha: float = 10) -> list:
        out = []
        for t, g in zip(types, grapes):
            p = self.posterior(rung, t, g, alpha)
            if rule == "balanced":
                p = p / np.maximum(self.prior, 1e-12)
            out.append(self.classes[int(np.argmax(p))])
        return out


def _cluster_ci(y, p, groups, seed: int) -> list[float]:
    rng = np.random.default_rng(seed)
    y, p, groups = np.asarray(y), np.asarray(p), np.asarray(groups)
    idx = {g: np.flatnonzero(groups == g) for g in np.unique(groups)}
    keys = list(idx)
    vals = []
    for _ in range(N_BOOT):
        ix = np.concatenate([idx[keys[k]] for k in rng.choice(len(keys), len(keys))])
        if len(set(y[ix])) > 1:
            vals.append(balanced_accuracy_score(y[ix], p[ix]))
    return [round(float(np.percentile(vals, 2.5)), 3), round(float(np.percentile(vals, 97.5)), 3)]


def dev_ladder(frame: pd.DataFrame, field: str, visible_grape: pd.Series, seed: int, n_splits: int = 5,
               titles: pd.Series | None = None) -> dict:
    """Out-of-fold balanced accuracy for every rung on dev rows that carry `field`.

    `frame` has columns type, grape (the stated first grape, used to fit) and
    group; `visible_grape` is the grape a contender may see under the condition
    (None where masked), used to predict. Passing `titles` adds L-title: its
    term majorities are fitted in the same producer folds, and where no term
    fires it takes the out-of-fold prediction of the dev-best non-title variant.
    `visible_grape` and `titles` must carry exactly `frame`'s index, so a caller
    cannot hand in rows that `frame` (dev) does not hold.
    """
    for name, given in (("visible_grape", visible_grape), ("titles", titles)):
        if given is not None and not given.index.equals(frame.index):
            raise ValueError(f"{name} is not indexed like frame")
    d = frame[frame[field].notna()].copy()
    d["seen"] = visible_grape.loc[d.index]
    y = d[field].to_numpy()
    variants = [("L0", "argmax", None)] + [(r, rule, None) for r in ("L0t",) for rule in ("argmax", "balanced")] + \
               [("L1", rule, a) for rule in ("argmax", "balanced") for a in ALPHAS]
    oof = {v: np.empty(len(d), dtype=object) for v in variants}
    title_oof = np.full(len(d), None, dtype=object)
    for tr, te in GroupKFold(n_splits=n_splits).split(d, groups=d["group"]):
        lad = Ladder(d["type"].iloc[tr], d["grape"].iloc[tr], d[field].iloc[tr])
        for rung, rule, a in variants:
            oof[(rung, rule, a)][te] = lad.predict(rung, d["type"].iloc[te], d["seen"].iloc[te], rule, a or 10)
        if titles is not None:
            title_oof[te] = TitleRung(titles.loc[d.index].iloc[tr], d[field].iloc[tr]).predict(
                titles.loc[d.index].iloc[te])
    rows = []
    for (rung, rule, a), p in oof.items():
        rows.append({"rung": rung, "rule": rule, "alpha": a,
                     "balanced_accuracy": round(float(balanced_accuracy_score(y, p)), 3),
                     "ci95": _cluster_ci(y, p, d["group"], seed)})
    out = {"field": field, "n_dev": int(len(d)), "classes": dict(Counter(y)), "variants": rows}
    if titles is not None:
        fb = max(rows, key=lambda r: r["balanced_accuracy"])
        hit = np.array([t is not None for t in title_oof])
        p = np.where(hit, title_oof, oof[(fb["rung"], fb["rule"], fb["alpha"])])
        rows.append({"rung": "L-title", "rule": None, "alpha": None,
                     "fallback": {k: fb[k] for k in ("rung", "rule", "alpha")}, "n_title_hits": int(hit.sum()),
                     "balanced_accuracy": round(float(balanced_accuracy_score(y, p)), 3),
                     "ci95": _cluster_ci(y, p, d["group"], seed)})
        frozen = TitleRung(titles.loc[d.index], d[field])
        out["l_title"] = {"other_terms_used": frozen.other, "min_rows": TITLE_MIN_ROWS,
                          "n_dev_titles_with_part_b_term": int(sum(title_terms(t)[0] is not None
                                                                   for t in titles.loc[d.index])),
                          "n_dev_titles_with_other_term": int(sum(bool(title_terms(t)[1])
                                                                  for t in titles.loc[d.index]))}
    out["best"] = max(rows, key=lambda r: r["balanced_accuracy"])
    return out
