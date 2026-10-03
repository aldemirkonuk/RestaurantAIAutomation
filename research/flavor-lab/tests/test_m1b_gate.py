"""EXP-M1b's instruments: the gate port against the TypeScript, the fast path against the port,
and the SIM-1 deal against the realised feed."""

import json
import re
from collections import Counter
from functools import lru_cache

import numpy as np
import pytest

from flavorlab import basket_gate as bg
from flavorlab import sim1
from flavorlab.gate_golden import GOLDEN
from flavorlab.m1b import SEED, wilson
from flavorlab.provenance import sha256_of


@lru_cache(maxsize=1)
def _inputs():
    return sim1.regenerate()


@lru_cache(maxsize=4)
def _tx(prefix):
    return bg.transactions_from_checks(sim1.deal(_inputs(), prefix))


def _golden():
    g = json.loads(GOLDEN.read_text())
    tuzlu = {"tuzlu-realised-first-400": lambda: _tx(sim1.SEED_REALISED)[:400],
             "tuzlu-realised-all": lambda: _tx(sim1.SEED_REALISED),
             "tuzlu-redeal-7-all": lambda: _tx(sim1.redeal_prefix(SEED, 7))}
    for f in g["fixtures"]:
        if f["transactions"] is None:
            f["transactions"] = tuzlu[f["name"]]()
    return g


def _opts(o):
    return {"min_count": o.get("minCount", 3), "min_support": o.get("minSupport", 0.0), "max_pairs": o.get("maxPairs")}


FLOATS = ("support", "lift", "chi2", "pValue", "confidenceAtoB", "confidenceBtoA")


# --- the port against the TypeScript --------------------------------------------------------

def test_golden_was_built_from_the_typescript_as_it_is_now():
    g = json.loads(GOLDEN.read_text())
    for k in ("association", "statistics"):
        assert g["sha256"][k] == sha256_of(bg.REPO / bg.TS_SOURCES[k]), f"{k}.ts changed: run python -m flavorlab gate-golden"


def test_port_matches_the_typescript_on_every_fixture():
    for f in _golden()["fixtures"]:
        py, ts = bg.pair_associations(f["transactions"], **_opts(f["opts"])), f["out"]
        assert len(py) == ts["n_pairs"], f["name"]
        assert sum(p["lift"] for p in py) == pytest.approx(ts["sum_lift"], rel=1e-12), f["name"]
        for a, b in zip(py, ts["pairs"]):
            assert (a["a"], a["b"], a["count"]) == (b["a"], b["b"], b["count"]), f["name"]
            for k in FLOATS:
                assert a[k] == pytest.approx(b[k], rel=1e-12, abs=1e-300), (f["name"], k)
        got, want = bg.gate(f["transactions"]), ts["gate"]
        assert (got and (got["a"], got["b"])) == (want and (want["a"], want["b"])), f["name"]


def test_gate_constants_are_the_ones_the_service_ships():
    src = (bg.REPO / bg.TS_SOURCES["gate"]).read_text()
    block = src[src.index("// Basket affinity."):][:700]
    for needle in ("transactions.length >= 10", "minCount: 3", "maxPairs: 3", "p.lift > 1.3 && p.pValue < 0.1"):
        assert needle in block, needle
    assert re.search(r"if \(itemNames\.length >= 2\) transactions\.push\(itemNames\);", src)
    assert (bg.MIN_TRANSACTIONS, bg.MIN_COUNT, bg.MAX_PAIRS, bg.LIFT, bg.P) == (10, 3, 3, 1.3, 0.1)


def test_a_lift_tie_goes_to_the_pair_seen_first_as_in_js():
    tie = [["C", "D"]] * 3 + [["A", "B"]] * 3 + [["E", "F"]] * 14
    assert bg.gate(tie)["a"] == "C" and bg.Run(tie).shipped()["a"] == "C"


def test_transaction_builder_keeps_checks_with_two_names():
    checks = [{"items": [{"name": "a"}, {"name": "b"}]}, {"items": [{"name": "a"}, {"name": ""}]},
              {"items": None}, {"items": [{"name": "a"}, {"name": "a"}]}]
    assert bg.transactions_from_checks(checks) == [["a", "b"], ["a", "a"]]


# --- the fast path against the port ----------------------------------------------------------

@pytest.mark.parametrize("prefix", [sim1.SEED_REALISED, sim1.redeal_prefix(SEED, 0), sim1.redeal_prefix(SEED, 1)])
def test_fast_run_equals_the_port_pair_by_pair(prefix):
    tx = _tx(prefix)
    slow = {(p["a"], p["b"]): p for p in bg.pair_associations(tx)}
    run = bg.Run(tx)
    assert len(run.lift) == len(slow)
    for j in range(len(run.lift)):
        p = run.pair(j)
        s = slow[(p["a"], p["b"])]
        assert p["count"] == s["count"]
        for k in ("lift", "chi2", "pValue"):
            assert p[k] == pytest.approx(s[k], rel=1e-12, abs=1e-300)
    assert run.shipped() == {k: bg.gate(tx)[k] for k in ("a", "b", "count", "lift", "chi2", "pValue")}


def test_fast_run_agrees_with_the_golden_gate():
    for f in _golden()["fixtures"]:
        if len(f["transactions"]) >= 10:
            got, want = bg.Run(f["transactions"]).shipped(), f["out"]["gate"]
            assert (got and (got["a"], got["b"])) == (want and (want["a"], want["b"])), f["name"]


def test_bh_step_up():
    p = np.array([0.001, 0.008, 0.039, 0.041, 0.042, 0.059, 0.074, 0.205, 0.212, 0.216])
    assert bg.bh_reject(p, 0.05).tolist() == [True, True] + [False] * 8
    assert bg.bh_reject(p, 0.10).tolist() == [True] * 6 + [False] * 4  # step-up: 0.059 <= 6/10 * 0.1


def test_holdout_needs_the_pair_on_both_halves():
    strong = [["x", "y"]] * 4 + [["p", "q"], ["r", "s"]] * 6
    assert bg.holdout(strong, strong)["a"] == "x"
    assert bg.holdout(strong, [["x", "p"], ["y", "q"]] * 8) is None


def test_wilson_interval():
    assert wilson(0, 1000)[0] == 0.0 and wilson(1000, 1000)[1] == 1.0
    assert wilson(50, 1000) == pytest.approx([0.0381, 0.0653], abs=2e-4)


# --- SIM-1 ----------------------------------------------------------------------------------

def test_ported_deal_reproduces_the_realised_feed():
    # regenerate() has already re-run the copied gen.py and matched its feed to the digest taken at copy time
    want = sim1.manifest()["realised_feed"]
    assert sim1.checks_digest(sim1.deal(_inputs(), sim1.SEED_REALISED)) == (want["checks"], want["sha256_checks_items"])


def _sold(checks, by_day=True):
    c = Counter()
    for x in checks:
        for i in x["items"]:
            c[(x["day"] if by_day else None, i["name"])] += i["qty"]
    return c


def test_a_redeal_keeps_every_days_sales_and_changes_only_who_had_what():
    real = sim1.deal(_inputs(), sim1.SEED_REALISED)
    re1 = sim1.deal(_inputs(), sim1.redeal_prefix(SEED, 3))
    assert _sold(real) == _sold(re1)
    assert [len(c["items"]) for c in real] != [len(c["items"]) for c in re1] or \
           [c["items"] for c in real] != [c["items"] for c in re1]


def test_the_pooled_null_keeps_quarter_totals_but_not_days():
    real = sim1.deal(_inputs(), sim1.SEED_REALISED)
    pooled = sim1.deal(_inputs(), sim1.redeal_prefix(SEED, 3), pooled=True)
    assert _sold(real, by_day=False) == _sold(pooled, by_day=False)
    assert _sold(real) != _sold(pooled)
