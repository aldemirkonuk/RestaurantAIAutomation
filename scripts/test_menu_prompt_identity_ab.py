"""The identity re-measure's scorer (r112 menu-r112-2), offline: no billed read."""
import importlib.util
from pathlib import Path

spec = importlib.util.spec_from_file_location("ab", Path(__file__).with_name("menu_prompt_identity_ab.py"))
ab = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ab)

W = lambda producer, vintage, price, **kw: {"producer": producer, "vintage": vintage, "bottle_price": price, **kw}  # noqa: E731


def run(items, stop="end_turn"):
    return {"items": items, "stop_reason": stop}


def test_a_line_is_keyed_on_what_the_menu_prints_not_how_it_is_named():
    a = ab.keys_of([W("Duckhorn", "2019", 120, name="Merlot")])
    b = ab.keys_of([W("duckhorn", 2019, 120.0, name="Duckhorn Merlot")])
    assert a == b


def test_dishes_and_unpriced_lines_are_not_keyed():
    keys = ab.keys_of([W("X", "2020", 50), {"kind": "dish", "name": "Meze", "bottle_price": 9}, W("Y", "2021", None)])
    assert sum(keys.values()) == 1


def test_a_glass_only_line_is_keyed_on_its_glass_price():
    assert ab.keys_of([{"producer": "Z", "vintage": None, "by_glass_price": 14}]) == ab.keys_of([{"producer": "z", "by_glass_price": 14.0}])


def test_agreement_is_pooled_multiset_jaccard():
    x = ab.keys_of([W("A", "1", 10), W("A", "1", 10), W("B", "2", 20)])
    y = ab.keys_of([W("A", "1", 10), W("B", "2", 20), W("C", "3", 30)])
    assert ab.agreement([(x, y)]) == 2 / 4


def test_gate_passes_when_cross_agreement_is_within_noise_of_self_agreement():
    same = [W(str(i), "2020", 10 + i) for i in range(20)]
    runs = {"m": {"A": run(same), "B1": run(same), "B2": run(same[:19] + [W("q", "2020", 99)])}}
    r = ab.score(runs)
    assert r["self_B1_B2"] == 19 / 21
    assert r["gate"] == "PASS"


def test_gate_fails_when_the_new_prompt_loses_lines_the_old_one_read():
    old = [W(str(i), "2020", 10 + i) for i in range(10)]
    runs = {"m": {"A": run(old), "B1": run(old[:6]), "B2": run(old[:6])}}
    r = ab.score(runs)
    assert r["cross"] == 0.6 and r["self_B1_B2"] == 1.0
    assert r["gate"] == "FAIL"


def test_a_truncated_or_missing_run_leaves_the_menu_out_and_says_so():
    ok = [W("a", "1", 1)]
    runs = {
        "cut": {"A": run(ok), "B1": run(ok, stop="max_tokens"), "B2": run(ok)},
        "half": {"A": run(ok), "B1": run(ok)},
        "fine": {"A": run(ok), "B1": run(ok), "B2": run(ok)},
    }
    r = ab.score(runs)
    assert r["menus"] == ["fine"]
    assert r["left_out_truncated_or_missing"] == ["cut", "half"]


def test_a_new_prompt_run_that_hits_max_tokens_where_the_old_one_finished_fails_the_gate():
    ok = [W(str(i), "2020", 10 + i) for i in range(10)]
    runs = {
        "cut": {"A": run(ok), "B1": run(ok, stop="max_tokens"), "B2": run(ok)},
        "fine": {"A": run(ok), "B1": run(ok), "B2": run(ok)},
    }
    r = ab.score(runs)
    assert r["new_prompt_truncated_where_old_finished"] == ["cut"]
    assert r["gate"] == "FAIL"


def test_a_menu_both_prompts_truncate_on_is_left_out_without_failing():
    ok = [W(str(i), "2020", 10 + i) for i in range(10)]
    runs = {
        "big": {"A": run(ok, stop="max_tokens"), "B1": run(ok, stop="max_tokens"), "B2": run(ok)},
        "fine": {"A": run(ok), "B1": run(ok), "B2": run(ok)},
    }
    r = ab.score(runs)
    assert r["new_prompt_truncated_where_old_finished"] == []
    assert r["gate"] == "PASS"


def test_a_new_prompt_that_disagrees_with_itself_fails_even_when_it_matches_the_old_one():
    old = [W(str(i), "2020", 10 + i) for i in range(10)]
    b1, b2 = old[:6], old[4:]  # B1 vs B2 share 2 of 10; A vs each is 0.6 (cross 0.6 >= self 0.2 - band)
    r = ab.score({"m": {"A": run(old), "B1": run(b1), "B2": run(b2)}})
    assert r["self_B1_B2"] < ab.SELF_BAR - ab.NOISE_BAND
    assert r["cross"] >= r["self_B1_B2"] - ab.NOISE_BAND
    assert r["gate"] == "FAIL"


def test_no_finished_menu_is_a_fail_not_a_pass():
    assert ab.score({})["gate"] == "FAIL"


def test_the_reply_parser_tolerates_fences_and_prose():
    assert ab.parse_reply('```json\n[{"producer":"a"}]\n```') == [{"producer": "a"}]
    assert ab.parse_reply('Here you go: [{"producer":"a"}] done') == [{"producer": "a"}]
    assert ab.parse_reply("no json") == []


def test_the_runner_refuses_to_run_without_a_key(monkeypatch, tmp_path):
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    (tmp_path / "a.txt").write_text("a")
    try:
        ab.run(tmp_path / "a.txt", tmp_path / "a.txt", [tmp_path / "x.pdf"], tmp_path / "out")
    except SystemExit as e:
        assert "not set" in str(e)
    else:
        raise AssertionError("ran without a key")
