"""The verifier must refuse what it cannot see. Run: python3 -m pytest scripts/test_verify_batch.py"""
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).parent))
sys.path.insert(0, str(pathlib.Path(__file__).parent / "lanes"))
import check as lanes  # noqa: E402
import verify_batch as v  # noqa: E402


def test_a_check_that_could_not_run_is_not_a_pass(tmp_path):
    assert v.run(("x", ["/no/such/program"], tmp_path), tmp_path)["state"] == "could not run"
    assert v.state_of("guard x", 2) == "could not run"
    assert v.state_of("web tests", 1) == "failed"
    assert v.state_of("web tests", 0) == "passed"


def test_guards_come_from_ci():
    found = v.guard_commands("        run: ./scripts/check_a.py\n        run: python3 scripts/check_b.py --self-test\n        run: echo hi\n")
    assert found == ["./scripts/check_a.py", "python3 scripts/check_b.py --self-test"]
    assert len(v.guard_commands((v.ROOT / ".github/workflows/ci.yml").read_text())) > 40


def test_each_changed_workspace_is_checked(tmp_path):
    names = [j[0] for j in v.plan(["apps/api-gateway/src/main.ts", "apps/mobile/package.json"], tmp_path)]
    for want in ("gateway typecheck", "gateway tests", "gateway boots", "mobile tests"):
        assert want in names
    assert "web tests" not in names


def test_a_shared_look_change_measures_every_page():
    assert v.pages_to_measure(["apps/web/src/pages/orders/next/a.tsx"]) == ["orders"]
    assert "calendar" in v.pages_to_measure(["apps/web/src/styles/motion.css"])


def test_every_file_has_one_owner():
    prefixes = [p for p, _ in lanes.OWNERS]
    assert len(prefixes) == len(set(prefixes))
    assert lanes.owner("apps/api-gateway/src/procurement/documents/a.ts") == "invoice-ai"
    assert lanes.owner("apps/api-gateway/src/procurement/a.ts") == "gw-procurement"
    assert lanes.owner("apps/web/src/App.tsx") == "integrator"
