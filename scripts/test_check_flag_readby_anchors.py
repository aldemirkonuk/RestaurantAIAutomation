#!/usr/bin/env python3
"""check_flag_readby_anchors.py must check EVERY ACTIVE entry, in either quote
style and either anchor shape, and must fail on a bad needle (#2728 review)."""
import importlib.util
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parent / "check_flag_readby_anchors.py"
spec = importlib.util.spec_from_file_location("guard", SCRIPT)
guard = importlib.util.module_from_spec(spec)
spec.loader.exec_module(guard)

REG = '''
  {
    key: "a_flag",
    defaultValue: true,
    readBy: 'common/orchestrator/inbound-responder.service.ts#.select("enable_ai_a")',
  },
  {
    key: "b_flag",
    defaultValue: false,
    readBy: 'common/orchestrator/inbound-responder.service.ts#.select("enable_ai_b")',
  },
  {
    key: "c_flag",
    defaultValue: false,
    readBy: "communications/inbox/house-inbox.service.ts:3",
  },
'''


class Guard(unittest.TestCase):
    def test_every_entry_is_parsed_in_both_quote_styles(self):
        got = guard.parse_active_entries(REG)
        self.assertEqual([k for k, _ in got], ["a_flag", "b_flag", "c_flag"])
        self.assertTrue(all(r for _, r in got))
        self.assertEqual(got[2][1], "communications/inbox/house-inbox.service.ts:3")

    def test_entry_without_readby_is_none_not_paired_with_next(self):
        src = REG.replace(
            '    readBy: \'common/orchestrator/inbound-responder.service.ts#.select("enable_ai_a")\',\n', ""
        )
        got = dict(guard.parse_active_entries(src))
        self.assertIsNone(got["a_flag"])
        self.assertIn("enable_ai_b", got["b_flag"])

    def _root(self, body: str) -> Path:
        d = Path(tempfile.mkdtemp())
        f = d / "apps/api-gateway/src/common/orchestrator/inbound-responder.service.ts"
        f.parent.mkdir(parents=True)
        f.write_text(body)
        return d

    def test_needle_present_on_gate_line_passes(self):
        root = self._root('x\n  .select("enable_ai_a")\n')
        rb = 'common/orchestrator/inbound-responder.service.ts#.select("enable_ai_a")'
        self.assertEqual(guard.check_anchor("a_flag", rb, root), [])

    def test_bad_needle_fails(self):
        root = self._root('x\n  .select("enable_ai_a")\n')
        rb = "common/orchestrator/inbound-responder.service.ts#.select(\"gone\")"
        self.assertEqual(len(guard.check_anchor("a_flag", rb, root)), 1)

    def test_needle_on_a_non_gate_line_fails(self):
        root = self._root("// mentions NOPE here\n")
        rb = "common/orchestrator/inbound-responder.service.ts#NOPE"
        self.assertEqual(len(guard.check_anchor("a_flag", rb, root)), 1)

    def test_real_registry_checks_all_active_entries(self):
        out = subprocess.run([sys.executable, str(SCRIPT)], capture_output=True, text=True)
        self.assertEqual(out.returncode, 0, out.stdout + out.stderr)
        n = len(guard.KEY_RE.findall(guard.REGISTRY.read_text().split("INACTIVE_FEATURE_FLAGS")[0]))
        self.assertIn(f"PASS -- {n} ACTIVE", out.stdout)


if __name__ == "__main__":
    unittest.main()
