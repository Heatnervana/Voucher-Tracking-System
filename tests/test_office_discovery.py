import importlib.util
import json
from pathlib import Path
from queue import Empty
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch


source = Path(__file__).resolve().parents[1] / "installer" / "Office discovery.py"
spec = importlib.util.spec_from_file_location("discovery", source)
app = importlib.util.module_from_spec(spec)
spec.loader.exec_module(app)
IP = "192.0.2.7"
CONFIG = dict(profile="Test", subnet="192.0.2.0/24", hostname="example.local", port=8443)


class DiscoveryTest(unittest.TestCase):
    def test_profile_timeout_recovers_without_restarting_task(self):
        probe = Mock()
        probe.indices.side_effect = [TimeoutError(), {7}]
        report = Mock()
        with patch.object(app, "publish_once", side_effect=KeyboardInterrupt) as publish, \
                patch.object(app.time, "sleep"), self.adapter(), self.assertRaises(KeyboardInterrupt):
            app.serve(CONFIG, probe, report)
        self.assertEqual(IP, publish.call_args.args[1])
        self.assertIn("TimeoutError", str(report.call_args_list))

    def adapter(self, *addresses):
        iface = SimpleNamespace(name="test", index=7,
                                ips=[SimpleNamespace(ip=ip) for ip in addresses or [IP]])
        return patch.object(app.ifaddr, "get_adapters", return_value=[iface])

    def test_requires_private_profile_matching_adapter_and_unique_address(self):
        probe = Mock()
        probe.indices.return_value = {7}
        with self.adapter(), patch.object(app, "ADAPTER", "TEST"):
            self.assertEqual(IP, app.office_address(CONFIG, probe))
        with self.adapter(), patch.object(app, "ADAPTER", "OTHER"):
            self.assertIsNone(app.office_address(CONFIG, probe))
        with self.adapter(IP, "192.0.2.10"):
            self.assertIsNone(app.office_address(CONFIG, probe))
        with self.adapter("198.51.100.7"):
            self.assertIsNone(app.office_address(CONFIG, probe))
        probe.indices.return_value = set()
        with self.adapter():
            self.assertIsNone(app.office_address(CONFIG, probe))

    def test_stuck_profile_process_is_replaced(self):
        with patch.object(app.subprocess, "Popen") as start, patch.object(app, "Thread"), \
                patch.object(app, "Queue") as queue:
            start.return_value.poll.return_value = None
            queue.return_value.get.side_effect = [Empty(), b'[7]', b'[7]']
            probe = app.ProfileProbe("Test")
            with self.assertRaises(TimeoutError):
                probe.indices()
            start.return_value.kill.assert_called_once()
            for _ in range(2):
                self.assertEqual({7}, probe.indices())
            self.assertEqual(2, start.call_count)
            probe.close()

    def test_health_restarts_only_after_consecutive_misses(self):
        report = Mock()
        with patch.object(app, "office_address", return_value=IP), \
                patch.object(app.time, "sleep"), \
                patch.object(app.time, "monotonic", side_effect=range(0, 1000, 60)), \
                patch.object(app, "answers", side_effect=[False, True, False, False, False]) as health:
            app.monitor(CONFIG, IP, Mock(), report)
        self.assertEqual(5, health.call_count)
        self.assertEqual("restarting_discovery", report.call_args.args[0])

    def test_network_change_withdraws_before_next_check(self):
        with patch.object(app, "office_address", return_value=None), \
                patch.object(app.time, "sleep"), patch.object(app, "answers") as health:
            app.monitor(CONFIG, IP, Mock(), Mock())
            health.assert_not_called()

    def test_profile_exception_withdraws_announcement(self):
        with patch.object(app, "Zeroconf") as zc:
            server = zc.return_value.__enter__.return_value
            server.get_service_info.return_value = None
            with self.assertRaises(TimeoutError):
                app.publish_once(CONFIG, IP, Mock(side_effect=TimeoutError), Mock())
            server.unregister_service.assert_called_once_with(server.register_service.call_args.args[0])

    def test_live_timeout_withdraws_then_readvertises_after_recheck(self):
        probe = Mock()
        probe.indices.side_effect = [{7}, TimeoutError(), set(), {7}, KeyboardInterrupt()]
        report = Mock()
        with self.adapter(), patch.object(app, "ADAPTER", "TEST"), \
                patch.object(app.time, "sleep"), patch.object(app, "Zeroconf") as zc:
            server = zc.return_value.__enter__.return_value
            server.get_service_info.return_value = None
            with self.assertRaises(KeyboardInterrupt):
                app.serve(CONFIG, probe, report)
            self.assertEqual(2, server.register_service.call_count)
            self.assertEqual(2, server.unregister_service.call_count)
            self.assertEqual(["advertising", "retrying", "waiting_for_office_network", "advertising"],
                             [event.args[0] for event in report.call_args_list])

    def test_three_failed_health_checks_recreate_publisher(self):
        probe = Mock()
        probe.indices.return_value = {7}
        with self.adapter(), patch.object(app.time, "sleep"), patch.object(app, "Zeroconf") as zc, \
                patch.object(app, "answers", side_effect=[OSError(), False, False, KeyboardInterrupt()]):
            server = zc.return_value.__enter__.return_value
            server.get_service_info.return_value = None
            with self.assertRaises(KeyboardInterrupt):
                app.serve(CONFIG, probe, Mock())
            self.assertEqual(2, server.register_service.call_count)
            self.assertEqual(2, server.unregister_service.call_count)

    def test_transfer_waits_for_legacy_server(self):
        with patch.object(app, "Zeroconf") as zc:
            server = zc.return_value.__enter__.return_value
            old = Mock(server="vouchertracker.local.")
            old.parsed_addresses.return_value = ["192.0.2.55"]
            server.get_service_info.side_effect = [None, old]
            report = Mock()
            app.publish_once(dict(CONFIG, hostname="vouchertracker.local"), IP, Mock(), report)
            server.register_service.assert_not_called()
            report.assert_called_once_with("waiting_for_old_server")

    def test_wrong_port_or_ip_does_not_pass_health_check(self):
        with patch.object(app, "Zeroconf") as zc:
            answer = zc.return_value.__enter__.return_value.get_service_info.return_value
            answer.server = "example.local."
            answer.port = 8443
            answer.parsed_addresses.return_value = [IP]
            self.assertTrue(app.answers(CONFIG, IP))
            answer.port = 443
            self.assertFalse(app.answers(CONFIG, IP))
            answer.port = 8443
            answer.parsed_addresses.return_value = ["192.0.2.99"]
            self.assertFalse(app.answers(CONFIG, IP))

    def test_status_and_log_record_transitions_only(self):
        with TemporaryDirectory() as directory:
            root = Path(directory)
            report = app.Reporter(root, CONFIG["hostname"])
            try:
                report("retrying", "TimeoutError")
                report("retrying", "TimeoutError")
                report("advertising")
                state = json.loads((root / "discovery.json").read_text())
                self.assertEqual("advertising", state["state"])
                lines = (root / "discovery.log").read_text().splitlines()
                self.assertEqual(2, len(lines))
                self.assertIn("TimeoutError", lines[0])
            finally:
                report.close()


if __name__ == "__main__":
    unittest.main()
