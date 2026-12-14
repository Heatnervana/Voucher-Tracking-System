"""Exercise the recovery decisions with fixed Composer responses."""
import json
import runpy
import subprocess
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

prepare = runpy.run_path(str(Path(__file__).with_name("repair-composer-audit.py")))["prepare"]


def audit(advisories, status=0, **fields):
    return subprocess.CompletedProcess([], status, json.dumps({"advisories": advisories, **fields}))


class RecoveryTest(unittest.TestCase):
    def simulate(self, *responses):
        with patch.dict(prepare.__globals__, composer=self.composer):
            self.composer.side_effect = responses
            return prepare()

    def setUp(self):
        self.composer = Mock()

    def test_clean_lockfiles_need_no_update(self):
        self.assertEqual(self.simulate(audit([]), audit([])), [])
        self.assertEqual(self.composer.call_count, 2)

    def test_updates_only_the_affected_formatter_then_audits_it_again(self):
        advisory = audit({"laravel/pint": [{}]}, 1)
        self.assertEqual(self.simulate(audit([]), advisory, subprocess.CompletedProcess([], 0), audit([])),
                         ["`.github/tools/pint`: laravel/pint"])
        self.assertEqual(self.composer.call_args_list[2].args, (
            ".github/tools/pint", "update", "--minimal-changes", "--no-install", "--no-scripts", "laravel/pint"
        ))

    def test_incomplete_or_unusable_reports_stop_before_resolution(self):
        for report in (audit([], **{"unreachable-repositories": ["registry"]}),
                       subprocess.CompletedProcess([], 100, ""), audit([], 1), audit({"--plugin": []}, 1)):
            with self.subTest(report=report), self.assertRaises(RuntimeError):
                self.simulate(report)

    def test_conflict_or_remaining_advisory_stops_publication(self):
        finding = audit({"laravel/pint": [{}]}, 1)
        for results in ((finding, subprocess.CompletedProcess([], 2)),
                        (finding, subprocess.CompletedProcess([], 0), finding)):
            with self.subTest(results=results), self.assertRaises(RuntimeError):
                self.simulate(*results)


if __name__ == "__main__":
    unittest.main()
