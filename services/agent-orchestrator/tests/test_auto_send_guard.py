"""The auto-send guard gives the same answers as its TypeScript source (ADR 0438)."""

import json
import subprocess
import sys
from pathlib import Path

import pytest

from core.auto_send_guard import auto_send_holds

ROOT = Path(__file__).resolve().parents[3]
CASES = ROOT / "apps/api-gateway/src/common/orchestrator/auto-send-guard.cases.json"
SYNC = ROOT / "scripts/sync_auto_send_guard.py"

# The orchestrator also ships as a container without the sibling tree.
requires_monorepo = pytest.mark.skipif(
    not CASES.exists(), reason="shared cases not present (standalone checkout)"
)


@requires_monorepo
def test_every_shared_case_gets_the_recorded_answer():
    cases = json.loads(CASES.read_text(encoding="utf-8"))
    assert len(cases) > 200
    wrong = [c["text"] for c in cases if auto_send_holds(c["text"]) != c["holds"]]
    assert wrong == []


@requires_monorepo
def test_generated_module_is_current():
    done = subprocess.run(
        [sys.executable, str(SYNC), "--check"], capture_output=True, text=True
    )
    assert done.returncode == 0, done.stdout + done.stderr


def test_the_fixed_templates_are_not_held():
    """Templates that send by themselves must not start waiting for a manager."""
    for text in (
        "Thank you for letting us know about the limited availability. We are "
        "interested and will confirm with our manager shortly.",
        "We are interested in 4 cases of wine. Please provide pricing and availability.",
    ):
        assert auto_send_holds(text) == []
