"""Exercise CI recovery with local job metadata and simulated registry responses."""
import json
import subprocess
import unittest
from unittest.mock import patch

from test_repair import decide, repair_npm


def job(*steps):
    return {"id": 27, "conclusion": "failure",
            "steps": [{"name": name, "conclusion": "failure"} for name in steps]}


class DecisionTest(unittest.TestCase):
    def setUp(self):
        self.run = {"event": "schedule", "head_repository": {"full_name": "owner/project"},
                    "head_branch": "main", "head_sha": "current", "run_attempt": 1,
                    "conclusion": "failure", "path": ".github/workflows/tests.yml"}

    def decide(self, *jobs):
        return decide(self.run, jobs, "owner/project", "current")

    def test_main_can_prepare_each_audit_fix(self):
        for event in ("push", "schedule"):
            self.run["event"] = event
            for tool in ("Composer", "npm"):
                actions, _ = self.decide(job(f"Audit {tool} dependencies"))
                self.assertEqual(actions, {tool.lower()})

    def test_stale_fork_and_pull_request_failures_are_read_only(self):
        for field, value in (("head_branch", "other"), ("head_sha", "old"), ("event", "pull_request"),
                             ("head_repository", {"full_name": "fork/project"}), ("head_repository", None),
                             ("path", ".github/workflows/other.yml"), ("conclusion", "success")):
            with self.subTest(field=field), patch.dict(self.run, {field: value}):
                self.assertEqual(self.decide(job("Audit npm dependencies"))[0], set())
                self.assertEqual(self.decide(job("Checkout code"))[0], set())

    def test_only_retry_setup_once(self):
        setup = job("Install Playwright Chromium")
        self.assertEqual(self.decide(setup)[0], {"retry"})
        self.assertEqual(self.decide(setup, job("Execute tests"))[0], set())
        self.assertEqual(self.decide(setup, job())[0], set())
        self.run["run_attempt"] = 2
        self.assertEqual(self.decide(setup)[0], set())

    def test_unknown_steps_never_become_commands_or_summary_text(self):
        actions, notes = self.decide(job("untrusted [link](url)"), job("Run Playwright smoke tests"))
        self.assertFalse(actions)
        self.assertNotIn("untrusted", str(notes))
        self.assertIn("Playwright", str(notes))
        self.assertIn("27", str(notes))

    def test_empty_report_needs_manual_review(self):
        actions, notes = self.decide()
        self.assertFalse(actions)
        self.assertTrue(notes)


def audit(count):
    return subprocess.CompletedProcess([], int(count > 0), json.dumps({
        "metadata": {"vulnerabilities": {"total": count}},
        "vulnerabilities": {"example": {}} if count else {},
    }))


class NpmRepairTest(unittest.TestCase):
    @patch("test_repair.subprocess.run")
    def test_clean_report_makes_no_changes(self, run):
        run.return_value = audit(0)
        self.assertFalse(repair_npm())
        self.assertEqual(run.call_count, 1)

    @patch("test_repair.subprocess.run")
    def test_fix_uses_only_the_lockfile_then_checks_install_and_reaudits(self, run):
        ok = subprocess.CompletedProcess([], 0)
        run.side_effect = [audit(1), ok, ok, audit(0)]
        self.assertTrue(repair_npm())
        commands = [call.args[0] for call in run.call_args_list]
        self.assertEqual(commands[1], ["npm", "audit", "fix", "--package-lock-only", "--ignore-scripts"])
        self.assertIn("--ignore-scripts", commands[2])
        self.assertEqual(commands[0], commands[3])

    @patch("test_repair.subprocess.run")
    def test_invalid_report_conflict_or_remaining_advisory_stops_publication(self, run):
        ok = subprocess.CompletedProcess([], 0)
        error = subprocess.CompletedProcess([], 1, '{"error":"offline"}')
        for responses in ([error], [audit(1), error], [audit(1), ok, error], [audit(1), ok, ok, audit(1)]):
            with self.subTest(responses=responses), self.assertRaises(RuntimeError):
                run.side_effect = responses
                repair_npm()


if __name__ == "__main__":
    unittest.main()
