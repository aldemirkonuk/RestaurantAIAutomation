"""Harness Phases B and C (ADR 0263 ruling 30; docs/evidence/routes/harness.md).

B: every run record says which code and which input bytes made it, a test partition refuses a
dirty tree or an unpinned input, and the reproduction list re-runs against HEAD.
C: a pre-registration carries one machine-readable block, and the decision rule is run by the
checker, so a claimed verdict can be compared with the rule's.
"""

import json
import subprocess

import numpy as np
import pandas as pd
import pytest
from sklearn.metrics import accuracy_score

from flavorlab import __main__ as cli
from flavorlab.attest import AttestationError, attest, code_state, input_shas
from flavorlab.decide import DecisionError, check_claim, decide, decide_files, holm, verify_record
from flavorlab.evaluation import evaluate
from flavorlab.prereg import block_problems, parse_block
from flavorlab.provenance import DatasetCard, save_registry
from flavorlab.rerun import REPRO, Check, compare, numeric_leaves, repro_text, resolve
from flavorlab.site import REPRO as SITE_REPRO
from flavorlab.testlog import new_prereg, read_log

SHA = "ab" * 32
CLEAN = lambda: {"commit": "c" * 40, "dirty": False}  # noqa: E731
DIRTY = lambda: {"commit": "c" * 40, "dirty": True}  # noqa: E731


def _block(**over) -> dict:
    b = {"prereg_id": "PR-T", "target": "F1", "split_id": "s", "split_sha256": SHA, "partition": "test",
         "label_card": "band", "inputs": "C-menu", "primary_metric": "spearman", "baseline": "base",
         "contenders": ["good"],
         "decision": {"rule": "paired_cluster_bootstrap", "n_boot": 1000, "seed": 7, "alpha": 0.05,
                      "multiplicity": "holm", "margin": 0.0},
         "analysis_code": {"module": "flavorlab.toy", "function": "run"}}
    b.update(over)
    return b


def _text(block) -> str:
    return f"# PR-T\n\nprose\n\n```prereg\n{json.dumps(block, indent=1)}\n```\n"


# --- Phase B: attestation ----------------------------------------------------------------

def _git(repo, *args):
    subprocess.run(["git", "-C", str(repo), *args], check=True, capture_output=True)


def test_code_state_reads_head_and_counts_untracked_files_as_dirty(tmp_path):
    lab = tmp_path / "lab"
    lab.mkdir()
    (lab / "a.py").write_text("x = 1\n")
    _git(tmp_path, "init", "-q")
    _git(tmp_path, "-c", "user.email=t@t", "-c", "user.name=t", "add", "lab/a.py")
    _git(tmp_path, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "t")
    clean = code_state(tmp_path, lab)
    assert len(clean["commit"]) == 40 and clean["dirty"] is False
    (lab / "new.py").write_text("")
    assert code_state(tmp_path, lab)["dirty"] is True


def test_an_unreadable_git_state_is_dirty_never_clean(tmp_path):
    assert code_state(tmp_path / "nowhere", tmp_path) == {"commit": None, "dirty": True}


def _c(cid, origin="real", generator="published_table", parents=(), sha=None, validation=None):
    return DatasetCard(dataset_id=cid, title=cid, origin=origin, generator=generator, source="t", licence="t",
                       licence_class="internal", version="1", parents=list(parents), sha256=sha, validation=validation)


def test_input_shas_cover_the_lineage_and_say_where_each_sha_comes_from():
    cards = {c.dataset_id: c for c in [
        _c("sommbench_wfc"), _c("band", "derived", "transformation", ["sommbench_wfc"], sha="d" * 64),
        _c("loose")]}
    shas = input_shas(["band", "loose"], cards)
    assert shas["band"] == {"sha256": "d" * 64, "basis": "card"}
    assert shas["sommbench_wfc"]["basis"] == "source_pin" and shas["sommbench_wfc"]["files"]["wfc-test.parquet"]
    assert shas["loose"] is None


def test_attest_refuses_a_dirty_tree_or_an_unpinned_input_on_test_only():
    cards = {"a": _c("a", sha="e" * 64), "b": _c("b")}
    with pytest.raises(AttestationError, match="clean"):
        attest(["a"], cards, partition="test", seed=1, code=DIRTY)
    with pytest.raises(AttestationError, match="clean"):
        attest(["a"], cards, partition="test", seed=1, code=lambda: {"commit": None, "dirty": False})
    with pytest.raises(AttestationError, match=r"unpinned: \['b'\]"):
        attest(["a", "b"], cards, partition="test", seed=1, code=CLEAN)
    dev = attest(["a", "b"], cards, partition="dev", seed=1, code=DIRTY)
    assert dev["code_commit"].endswith("+dirty") and dev["input_shas"]["b"] is None
    inst = attest(["b"], cards, partition="test", seed=1, instrument_test=True, code=DIRTY)
    assert inst["code_commit"].endswith("+dirty")
    ok = attest(["a"], cards, partition="test", seed=3, code=CLEAN)
    assert ok["code_commit"] == "c" * 40 and ok["seed"] == 3 and ok["libraries"]["numpy"]


@pytest.fixture
def lab(tmp_path):
    (tmp_path / "data").mkdir()
    (tmp_path / "report.json").write_text("{}")
    reg = tmp_path / "data" / "REGISTRY.json"
    save_registry({c.dataset_id: c for c in [
        _c("alko", sha="a" * 64),
        _c("band", "derived", "transformation", ["alko"], sha="b" * 64, validation="report.json"),
        _c("unpinned_band", "derived", "transformation", ["alko"], validation="report.json"),
    ]}, reg)
    prereg = new_prereg("PR-T", "toy", prereg_dir=tmp_path)
    prose, _, _ = prereg.read_text().partition("```prereg")
    prereg.write_text(prose.replace("<fill>", "done") + f"split sha256 {SHA}\n\n" + _text(_block()))
    return tmp_path, reg, prereg


def _eval(lab_, label="band", **kw):
    root, reg, prereg = lab_
    kw.setdefault("partition", "test")
    kw.setdefault("metric", accuracy_score)
    return evaluate(target="F1", label_card=label, feature_cards=[], y_true=[1, 0, 1], y_pred=[1, 0, 0],
                    split_id="s", split_sha256=SHA, prereg=prereg, registry=reg, root=root,
                    results_dir=root / "results", log_path=root / "log.jsonl", committed_at=lambda _: "c0ffee",
                    **kw)


def test_a_dirty_or_unpinned_test_run_is_refused_before_the_test_opens(lab):
    root = lab[0]
    with pytest.raises(AttestationError):
        _eval(lab, code=DIRTY)
    with pytest.raises(AttestationError):
        _eval(lab, label="unpinned_band", code=CLEAN)
    assert read_log(root / "log.jsonl") == [] and not (root / "results").exists()


def test_a_clean_test_run_records_commit_inputs_seed_and_libraries(lab):
    rec = _eval(lab, code=CLEAN, seed=11)
    assert rec["code_commit"] == "c" * 40 and rec["seed"] == 11
    assert set(rec["input_shas"]) == {"alko", "band"} and rec["libraries"]["scikit-learn"]
    line = json.loads((lab[0] / "results" / "runs.jsonl").read_text().splitlines()[-1])
    assert line["code_commit"] == "c" * 40 and line["input_shas"]["band"]["sha256"] == "b" * 64


def test_a_dev_run_from_a_dirty_tree_is_kept_but_says_so(lab):
    assert _eval(lab, code=DIRTY, partition="dev")["code_commit"].endswith("+dirty")


# --- Phase B: the re-run harness ---------------------------------------------------------

def test_every_reproduction_is_a_real_command_and_the_page_prints_this_list():
    parser_cmds = {"adapt-wine-corpus", "exp-uci-quality", "exp-fwp-shortcut", "m0-wfc", "m0-baselines", "m0-alko",
                   "m1b", "s1-dev"}
    assert {r.argv[0] for r in REPRO} <= parser_cmds
    assert all(f'"{r.argv[0]}"' in open(cli.__file__).read() for r in REPRO)
    assert len({r.rid for r in REPRO}) == len(REPRO) and all(r.checks for r in REPRO)
    assert SITE_REPRO == repro_text() and all(r.rid in SITE_REPRO for r in REPRO)


def test_resolve_picks_list_elements_by_key_and_refuses_ambiguity():
    doc = {"datasets": [{"dataset_id": "a", "sha256": "1"}, {"dataset_id": "b", "sha256": "2"}], "v": [5, 6]}
    assert resolve(doc, "/datasets/dataset_id=b/sha256") == "2" and resolve(doc, "/v/1") == 6
    with pytest.raises(KeyError):
        resolve({"d": [{"k": 1}, {"k": 1}]}, "/d/k=1")


def test_compare_catches_a_changed_a_missing_and_an_added_number():
    a = {"x": 1.0, "y": {"z": [0.5, 0.25]}, "s": "keep", "flag": True}
    assert compare(Check("f"), a, json.loads(json.dumps(a))) == []
    assert compare(Check("f"), a, {**a, "x": 1.0 + 1e-6})
    assert compare(Check("f"), a, {"y": a["y"]})
    assert compare(Check("f"), a, {**a, "new": 2})
    assert compare(Check("f", ignore=("x",)), a, {**a, "x": 9}) == []
    assert compare(Check("f", "/s"), a, {**a, "s": "other"})
    assert compare(Check("f"), {"s": "only text"}, {"s": "only text"}), "a check that checks nothing must fail"
    assert numeric_leaves(a) == {"/x": 1.0, "/y/z/0": 0.5, "/y/z/1": 0.25}


def test_every_checked_file_is_committed_at_head():
    from flavorlab.rerun import committed_json
    missing = sorted({c.file for r in REPRO for c in r.checks if committed_json(c.file) is None})
    assert not missing, f"reproduction checks point at files not committed at HEAD: {missing}"


# --- Phase C: the pre-registration block -------------------------------------------------

def test_the_block_must_exist_parse_and_match_the_run():
    assert block_problems("no block", split_sha256=SHA) == ["no ```prereg block"]
    assert block_problems(_text(_block()), split_sha256=SHA, target="F1", split_id="s") == []
    assert any("split_sha256" in p for p in block_problems(_text(_block()), split_sha256="cd" * 32))
    assert any("target" in p for p in block_problems(_text(_block()), split_sha256=SHA, target="F2"))
    assert any("split_id" in p for p in block_problems(_text(_block()), split_sha256=SHA, split_id="t"))
    assert "exactly one" in block_problems(_text(_block()) * 2, split_sha256=SHA)[0]
    assert "not JSON" in block_problems("```prereg\n{nope\n```\n", split_sha256=SHA)[0]


@pytest.mark.parametrize("over, needle", [
    ({"primary_metric": "accuracy"}, "primary_metric"),
    ({"contenders": []}, "contenders"),
    ({"contenders": ["base"]}, "baseline is also"),
    ({"contenders": ["a", "a"]}, "repeat"),
    ({"partition": "dev"}, "partition"),
    ({"split_sha256": "short"}, "not a sha256"),
    ({"surprise": 1}, "undeclared keys"),
    ({"decision": {**_block()["decision"], "n_boot": 10}}, "n_boot"),
    ({"decision": {**_block()["decision"], "alpha": 0.9}}, "alpha"),
    ({"decision": {**_block()["decision"], "multiplicity": "none"}}, "multiplicity"),
    ({"decision": {**_block()["decision"], "rule": "eyeball"}}, "rule"),
    ({"decision": {**_block()["decision"], "margin": -0.1}}, "margin"),
    ({"decision": {k: v for k, v in _block()["decision"].items() if k != "seed"}}, "seed"),
    ({"secondary": [{"metric": "spearman", "role": "confirmatory"}]}, "secondary"),
])
def test_a_malformed_block_is_named(over, needle):
    assert any(needle in p for p in block_problems(_text(_block(**over)), split_sha256=SHA))


def test_the_skeleton_block_cannot_pass_for_a_filled_one(tmp_path):
    text = new_prereg("PR-S", "skeleton", prereg_dir=tmp_path).read_text()
    assert "placeholder" in block_problems(text, split_sha256=SHA)[0]


# --- Phase C: the decision-rule executor -------------------------------------------------

def _frame(n=240, clusters=60, seed=0):
    rng = np.random.default_rng(seed)
    y = rng.normal(size=n)
    return pd.DataFrame({"y_true": y, "cluster": np.repeat(np.arange(clusters), n // clusters),
                         "base": rng.normal(size=n), "good": y + rng.normal(scale=0.3, size=n),
                         "same": None})


def test_holm_steps_down_and_stops_at_the_first_failure():
    assert holm({"a": 0.01, "b": 0.04, "c": 0.03}, 0.05) == {"a": True, "c": False, "b": False}
    assert holm({"a": 0.01, "b": 0.02}, 0.05) == {"a": True, "b": True}


def test_a_real_skill_passes_and_a_copy_of_the_baseline_fails():
    f = _frame()
    f["same"] = f["base"]
    out = decide(_block(contenders=["good", "same"]), f)
    assert out["contenders"]["good"]["verdict"] == "pass" and out["contenders"]["good"]["lower_bound_bonferroni"] > 0
    assert out["contenders"]["same"]["verdict"] == "fail" and out["contenders"]["same"]["p_one_sided"] == 1.0
    assert out["verdict"] == "pass" and out["n_clusters"] == 60
    assert decide(_block(contenders=["good", "same"]), f) == out, "same seed, same decision"


def test_a_margin_the_skill_does_not_clear_fails():
    f = _frame().drop(columns="same")
    skill = decide(_block(), f)["contenders"]["good"]["skill"]
    d = {**_block()["decision"], "margin": skill + 0.5}
    assert decide(_block(decision=d), f)["verdict"] == "fail"


def test_undeclared_missing_or_nan_predictions_are_refused():
    f = _frame()
    with pytest.raises(DecisionError, match="undeclared"):
        decide(_block(), f)  # "same" is not declared
    with pytest.raises(DecisionError, match="missing"):
        decide(_block(contenders=["good", "other"]), f.drop(columns="same"))
    g = f.drop(columns="same")
    g.loc[3, "good"] = np.nan
    with pytest.raises(DecisionError, match="NaN"):
        decide(_block(), g)


def test_a_claim_that_disagrees_with_the_rule_is_caught(tmp_path):
    f = _frame().drop(columns="same")
    pre, pred = tmp_path / "p.md", tmp_path / "pred.csv"
    pre.write_text(_text(_block()))
    f.to_csv(pred, index=False)
    rec = decide_files(pre, pred)
    assert check_claim(rec, rec) == []
    assert check_claim(rec, {**rec, "verdict": "fail"})
    assert check_claim(rec, {"verdict": "pass", "contenders": {"good": {"verdict": "fail"}}})
    stored = tmp_path / "decision.json"
    stored.write_text(json.dumps(rec))
    assert verify_record(stored, pre, pred) == []
    stored.write_text(json.dumps({**rec, "verdict": "fail"}))
    assert verify_record(stored, pre, pred)
    stored.write_text(json.dumps(rec))
    f.assign(good=f["base"]).to_csv(pred, index=False)
    assert any("not the file" in p for p in verify_record(stored, pre, pred))


def test_the_executor_reads_the_block_not_the_prose(tmp_path):
    pre = tmp_path / "p.md"
    pre.write_text("## Decision number\n\nalpha 0.5, margin -1\n\n" + _text(_block()))
    assert parse_block(pre.read_text())["decision"]["alpha"] == 0.05


def test_open_test_refuses_prose_without_a_block_or_with_another_runs_block(tmp_path):
    from flavorlab.testlog import TestLogError, open_test
    prose = new_prereg("PR-P", "prose only", prereg_dir=tmp_path).read_text().partition("```prereg")[0]
    p = tmp_path / "PR-P.md"
    p.write_text(prose.replace("<fill>", "done") + f"split sha256 {SHA}\n")
    with pytest.raises(TestLogError, match="no ```prereg block"):
        open_test("F1", "s", SHA, p, log_path=tmp_path / "log.jsonl", committed_at=lambda _: "c0ffee")
    p.write_text(prose.replace("<fill>", "done") + f"split sha256 {SHA}\n\n" + _text(_block(target="F9")))
    with pytest.raises(TestLogError, match="target"):
        open_test("F1", "s", SHA, p, log_path=tmp_path / "log.jsonl", committed_at=lambda _: "c0ffee")
    assert read_log(tmp_path / "log.jsonl") == []


# --- after the adversarial audit (2026-10-08) --------------------------------------------

def test_a_metric_that_raises_on_test_consumes_nothing(lab):
    root = lab[0]

    def refuse(_y, _p):
        raise ValueError("executor refusal")
    with pytest.raises(ValueError, match="executor refusal"):
        _eval(lab, code=CLEAN, metric=refuse)
    assert read_log(root / "log.jsonl") == [] and not (root / "results").exists()
    assert _eval(lab, code=CLEAN)["flag"] is None, "the test is still unopened, so it opens cleanly"


def test_input_files_are_hashed_and_a_missing_one_refuses_a_test(tmp_path):
    cards = {"a": _c("a", sha="e" * 64)}
    f = tmp_path / "mask.json"
    f.write_text("{}")
    out = attest(["a"], cards, partition="test", seed=1, code=CLEAN, files=[f])
    assert out["input_shas"][f"file:{f}"]["basis"] == "file" and len(out["input_shas"][f"file:{f}"]["sha256"]) == 64
    with pytest.raises(AttestationError, match="unpinned"):
        attest(["a"], cards, partition="test", seed=1, code=CLEAN, files=[tmp_path / "gone.json"])


def test_a_claim_with_right_verdicts_but_wrong_numbers_is_caught():
    rec = decide(_block(), _frame().drop(columns="same"))
    bad = json.loads(json.dumps(rec))
    bad["contenders"]["good"]["skill"] += 0.01
    assert any("good.skill" in p for p in check_claim(rec, bad))
    bad = json.loads(json.dumps(rec))
    bad["baseline"]["point"] = 0.0
    assert any("baseline.point" in p for p in check_claim(rec, bad))


def test_the_s1_block_must_describe_what_run_test_does():
    from pathlib import Path
    from flavorlab import s1
    text = (Path(s1.__file__).parents[1] / "docs" / "prereg" / "EXP-S1.md").read_text()
    block = parse_block(text)
    assert s1.block_matches_run(block) == []
    for over in ({"contenders": ["L1g", "L2"]}, {"baseline": "L1g"}, {"label_card": "wfc_eu_term_still_v2"},
                 {"inputs": "C-full"}, {"analysis_code": {"module": "flavorlab.s1", "function": "dev"}}):
        assert s1.block_matches_run({**block, **over}), over
