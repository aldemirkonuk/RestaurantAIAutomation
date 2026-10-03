"""Aroma descriptor -> aroma family lexicon (version AROMA_LEXICON_VERSION).

Built against the 544 distinct descriptors in
datasets/menu_corpus/enriched/enriched.json (measured 2026-10-02). Matching is
longest-phrase-first with masking, so "black cherry" scores black fruit only and
never also red fruit through "cherry", and "orange blossom" scores floral, not
citrus.

Two kinds of keys sit outside the v1 contract:
- PROPOSED families (fruit_orchard, autolytic, dried_fruit_honey, nutty_oxidative,
  dairy) are scored separately and kept in `extras`, so PROP-001 can promote them
  without re-running anything. They are not part of the flavor space until accepted.
- STRUCTURE words (elegant, structured, tannins, crisp...) describe the wine, not
  an aroma, and are ignored but counted.
"""

from __future__ import annotations

import re
from collections import Counter
from dataclasses import dataclass, field

from .space import AROMA_FAMILIES

AROMA_LEXICON_VERSION = "1.0.0"

PROPOSED_FAMILIES = ("fruit_orchard", "autolytic", "dried_fruit_honey", "nutty_oxidative", "dairy")

# keyword -> families. Multi-word keys win over the words inside them.
_KEYWORDS: dict[str, tuple[str, ...]] = {}


def _add(families: tuple[str, ...], *words: str) -> None:
    for w in words:
        _KEYWORDS[w] = families


# --- contract families -------------------------------------------------------
_add(("fruit_red",), "red fruit", "red fruits", "red berries", "red berry", "red cherry", "cherry", "cherries",
     "strawberry", "wild strawberry", "raspberry", "cranberry", "red currant", "redcurrant", "pomegranate",
     "tart cherry", "sour cherry", "red plum", "ripe cherry", "dried cherry", "berry", "berries")
_add(("fruit_black",), "black fruit", "dark fruit", "dark fruits", "black cherry", "dark cherry", "plum", "plums",
     "dark plum", "blackberry", "blackberries", "blackcurrant", "black currant", "cassis", "dark berries",
     "dark berry", "black berries", "blueberry", "prune", "dried plum", "dark currant", "mulberry", "jammy")
_add(("fruit_red", "fruit_black"), "red and black fruit", "red and dark fruit", "dark red fruit")
_add(("fruit_citrus",), "citrus", "citric", "lemon", "lime", "grapefruit", "orange", "orange peel", "bitter orange",
     "citrus zest", "lemon zest", "lemon curd", "candied citrus", "yuzu", "mandarin", "tangerine", "zest",
     "citrus liqueur", "orange liqueur", "dry curaçao", "bergamot")
_add(("fruit_tropical",), "tropical", "tropical fruit", "pineapple", "passionfruit", "passion fruit", "lychee",
     "mango", "banana", "melon", "watermelon", "honeydew", "guava", "papaya", "exotic fruit", "persimmon")
_add(("fruit_stone",), "stone fruit", "white stone fruit", "peach", "white peach", "yellow peach", "apricot",
     "nectarine", "ripe stone fruit", "tart stone fruit", "light stone fruit", "sweet stone fruit")
_add(("floral",), "floral", "flowers", "flower", "white flowers", "white flower", "violet", "violets", "rose",
     "roses", "rose petal", "honeysuckle", "elderflower", "acacia", "chamomile", "camomile", "heather", "iris",
     "hawthorn", "orange blossom", "jasmine", "lavender", "blossom", "muscat")
_add(("herbal",), "herbs", "herb", "herbal", "herbaceous", "herbal notes", "herbal note", "herb notes", "garrigue",
     "mint", "eucalyptus", "sage", "thyme", "rosemary", "grass", "grassy", "cut grass", "bell pepper",
     "green bell pepper", "green pepper", "green capsicum", "fennel", "tea", "pine", "resin", "nettle", "myrtle",
     "fynbos", "celery", "green herbs", "green herb", "fresh herbs", "dried herbs", "wild herbs",
     "mediterranean herbs", "mediterranean herb", "bitter herbs", "lemongrass", "green note", "vegetable", "hoppy",
     "quinine", "amaro")
_add(("spice",), "spice", "spices", "spiced", "spicy", "pepper", "peppery", "black pepper", "white pepper",
     "licorice", "liquorice", "anise", "clove", "cinnamon", "baking spice", "warm spice", "subtle spice", "ginger",
     "saffron", "nutmeg", "peppery spice", "gingerbread")
_add(("earthy",), "earth", "earthy", "earthiness", "forest floor", "mineral", "minerals", "minerality", "minerally",
     "flint", "flinty", "flintiness", "gunflint", "chalk", "chalky", "slate", "graphite", "stone", "wet stone",
     "limestone", "granite", "gravel", "volcanic", "saline", "salinity", "briny", "oyster shell", "sea spray",
     "iodine", "iron", "copper", "steel", "dust", "rutherford dust", "tar", "petrol", "salt", "salty", "seaweed",
     "pencil shaving")
_add(("oak_toast",), "oak", "toasted oak", "oak spice", "subtle oak", "vanilla", "toast", "toasty", "toasted", "cedar",
     "cedarwood", "smoke", "smoky", "smoked", "gentle smoke", "subtle smoke", "chocolate", "dark chocolate",
     "bitter chocolate", "cocoa", "mocha", "coffee", "roasted beans", "caramel", "toffee", "butterscotch", "char",
     "roasted", "cigar box", "wood", "creamy oak", "rich oak", "elegant oak", "balanced oak", "mineral oak", "cola",
     "molasses", "peat", "peaty")
_add(("savory",), "savory", "savoury", "leather", "leathery notes", "tobacco", "tobacco leaf", "mushroom", "truffle",
     "truffles", "smoked meat", "meat", "game", "olive", "soy", "umami", "medicinal")

# --- proposed families (PROP-001), kept in extras --------------------------------
_add(("fruit_orchard",), "apple", "green apple", "red apple", "yellow apple", "ripe apple", "baked apple", "pear",
     "ripe pear", "quince", "orchard fruit", "orchard", "tree fruit", "white fruit", "green fruit", "gooseberry",
     "honeyed apple")
_add(("autolytic",), "yeast", "brioche", "toasted brioche", "bread", "bread dough", "bread crust", "toasted bread",
     "lees", "biscuit", "pastry", "dough")
_add(("dried_fruit_honey",), "honey", "honeyed", "dried fruit", "raisin", "dried apricot", "dried fig", "fig", "date",
     "candied fruit", "beeswax", "wax", "lanolin", "botrytis", "botrytized")
_add(("nutty_oxidative",), "hazelnut", "hazelnuts", "almond", "almonds", "bitter almond", "toasted almond", "nuts",
     "nut", "nutty", "nuttiness", "walnut", "cashew", "toasted hazelnut", "roasted hazelnut", "toasted nuts",
     "oxidative", "oxidative notes", "oxidation", "oxidative fruit", "sherry", "hazelnut butter")
_add(("dairy",), "butter", "buttery", "cream", "creamy")

# Descriptors of structure or quality, not aroma. Ignored, counted.
STRUCTURE_WORDS = frozenset("""
elegant elegance fresh freshness structured structure complex complexity balanced dry crisp smooth refined fruity
approachable light powerful rich silky tannin tannins tannic sweet clean rustic delicate bright warm warming tart
aromatic concentrated linear juicy textured intense bold accessible precise fine finesse supple tense lean robust
seamless vibrant layered depth integrated mature matured age aged power textural sophisticated luxurious acid acidic
acidity sweetness bitter bitter-sweet ripe fruit grape spirit whiskey rum port natural funky hazy effervescent bubbles
""".split())

_ALL_FAMILIES = set(AROMA_FAMILIES) | set(PROPOSED_FAMILIES)
assert all(f in _ALL_FAMILIES for fams in _KEYWORDS.values() for f in fams), "lexicon names an unknown family"

_PATTERNS = sorted(_KEYWORDS, key=len, reverse=True)
_REGEX = re.compile(r"(?<![a-z])(" + "|".join(re.escape(k) for k in _PATTERNS) + r")(?![a-z])")


def families_of(descriptor: str) -> tuple[str, ...]:
    """Families a single descriptor belongs to (longest match first, masked)."""
    text = descriptor.strip().lower()
    found: list[str] = []
    for m in _REGEX.finditer(text):  # finditer is left-to-right and non-overlapping; alternation is longest-first
        for f in _KEYWORDS[m.group(1)]:
            if f not in found:
                found.append(f)
    return tuple(found)


TIER_WEIGHTS = {"primary_aromas": 1.0, "secondary_aromas": 0.6, "tertiary_aromas": 0.4, "flavor_profile": 0.5}


@dataclass
class AromaScore:
    contract: dict[str, float]
    proposed: dict[str, float]
    matched: int = 0
    structure_words: int = 0
    unmatched: Counter = field(default_factory=Counter)

    @property
    def total(self) -> int:
        return self.matched + self.structure_words + sum(self.unmatched.values())


def score_aromas(tiers: dict[str, list[str] | None]) -> AromaScore:
    """Weighted family presence over the aroma tiers, normalised so the top family is 1.0."""
    raw = {f: 0.0 for f in _ALL_FAMILIES}
    out = AromaScore(contract={}, proposed={})
    for tier, weight in TIER_WEIGHTS.items():
        for d in tiers.get(tier) or []:
            d = (d or "").strip().lower()
            if not d:
                continue
            fams = families_of(d)
            if fams:
                out.matched += 1
                for f in fams:
                    raw[f] += weight / len(fams)
            elif d in STRUCTURE_WORDS or all(w in STRUCTURE_WORDS for w in re.split(r"[\s-]+", d)):
                out.structure_words += 1
            else:
                out.unmatched[d] += 1
    top = max(raw.values())
    norm = {f: (v / top if top > 0 else 0.0) for f, v in raw.items()}
    out.contract = {f: round(norm[f], 4) for f in AROMA_FAMILIES}
    out.proposed = {f: round(norm[f], 4) for f in PROPOSED_FAMILIES}
    return out
