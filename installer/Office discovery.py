"""Announce the office HTTPS endpoint only on the configured private network."""
import argparse
import base64
from datetime import datetime, timezone
import ipaddress
import json
import logging
from logging.handlers import RotatingFileHandler
import os
from pathlib import Path
from queue import Empty, Queue
import subprocess
from threading import Thread
import time

import ifaddr
from zeroconf import IPVersion, NonUniqueNameException, ServiceInfo, Zeroconf


# The original server's maintenance tool sets this GUID on its installed copy.
ADAPTER = None
SERVICE_TYPE = "_https._tcp.local."
POWERSHELL = Path(os.environ["SystemRoot"]) / "System32/WindowsPowerShell/v1.0/powershell.exe"
PROFILE_COMMAND = r"""
$ErrorActionPreference = 'Stop'
while ($null -ne ($request = [Console]::ReadLine())) {
    try {
        $profileName = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($request))
        $indices = @(Get-NetConnectionProfile | Where-Object {
            $_.NetworkCategory -eq 'Private' -and $_.Name -eq $profileName
        } | ForEach-Object { [int]$_.InterfaceIndex })
        [Console]::WriteLine(('[' + ($indices -join ',') + ']'))
    } catch { [Console]::WriteLine('error') }
}
"""


class ProfileProbe:
    """Reuse one PowerShell session. Never reuse a stale network decision."""

    def __init__(self, profile):
        self.request = base64.b64encode(profile.encode("utf-8")) + b"\n"
        self.process = None

    @staticmethod
    def read_replies(stream, replies):
        with stream:
            try:
                for line in stream:
                    replies.put(line)
            finally:
                replies.put(b"")

    def indices(self):
        if self.process is None or self.process.poll() is not None:
            self.close()
            self.process = subprocess.Popen(
                [str(POWERSHELL), "-NoProfile", "-NonInteractive", "-Command", PROFILE_COMMAND],
                stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                creationflags=subprocess.CREATE_NO_WINDOW,
            )
            self.replies = Queue()
            Thread(target=self.read_replies, args=(self.process.stdout, self.replies),
                   daemon=True).start()
        try:
            self.process.stdin.write(self.request)
            self.process.stdin.flush()
            try:
                reply = self.replies.get(timeout=12)
            except Empty:
                raise TimeoutError("profile lookup") from None
            if not reply or reply.strip() == b"error":
                raise OSError("profile lookup")
            indices = json.loads(reply)
            if not isinstance(indices, list) or any(type(i) is not int for i in indices):
                raise ValueError("unexpected profile reply")
            return set(indices)
        except (OSError, ValueError):
            self.close()
            raise

    def close(self):
        process, self.process = self.process, None
        if process is not None:
            if process.poll() is None:
                process.kill()
            process.stdin.close()
            process.wait(timeout=3)


def office_address(config, probe):
    indices = probe.indices()
    network = ipaddress.ip_network(config["subnet"])
    candidates = {
        address.ip for adapter in ifaddr.get_adapters() if adapter.index in indices
        and (ADAPTER is None or adapter.name.upper() == ADAPTER.upper())
        for address in adapter.ips if isinstance(address.ip, str)
        and ipaddress.ip_address(address.ip) in network
    }
    return candidates.pop() if len(candidates) == 1 else None


class Reporter:
    def __init__(self, root, hostname):
        self.path = root / "discovery.json"
        self.hostname = hostname
        self.last = None
        self.log = logging.Logger("discovery")
        self.handler = RotatingFileHandler(root / "discovery.log", maxBytes=131072,
                                           backupCount=2, encoding="utf-8", delay=True)
        self.log.addHandler(self.handler)

    def __call__(self, state, reason=""):
        if self.last == (state, reason):
            return
        stamp = datetime.now(timezone.utc).isoformat(timespec="seconds")
        self.log.info("%s %s %s", stamp, state, reason)
        try:
            temporary = self.path.with_suffix(".tmp")
            temporary.write_text(json.dumps(dict(hostname=self.hostname, state=state,
                                                  reason=reason, changed=stamp)), encoding="utf-8")
            temporary.replace(self.path)
            self.last = (state, reason)
        except OSError as error:
            self.log.warning("%s status_write_failed %s", stamp, type(error).__name__)

    def close(self):
        self.handler.close()


def instance_name(config):
    label = "Voucher Tracker" if ADAPTER else config["hostname"].split(".")[0]
    return f"{label}.{SERVICE_TYPE}"


def answers(config, address):
    # Use a fresh listener so the publisher's own cached record cannot pass the check.
    with Zeroconf(interfaces=[address], ip_version=IPVersion.V4Only) as client:
        peer = client.get_service_info(SERVICE_TYPE, instance_name(config), timeout=3500)
        return bool(peer and peer.server and
                    peer.server.rstrip(".").casefold() == config["hostname"].rstrip(".").casefold()
                    and peer.port == config["port"] and set(peer.parsed_addresses()) == {address})


def monitor(config, address, probe, report):
    misses = 0
    next_check = 0
    while True:
        time.sleep(8)
        if office_address(config, probe) != address:
            report("network_changed")
            return
        if time.monotonic() < next_check:
            continue
        reason = "no_matching_answer"
        try:
            healthy = answers(config, address)
        except (OSError, RuntimeError) as error:
            healthy = False
            reason = type(error).__name__
        if healthy:
            misses = 0
            next_check = time.monotonic() + 55
            report("advertising")
        else:
            misses += 1
            report("health_check_failed", reason)
            if misses >= 3:
                report("restarting_discovery", reason)
                return


def publish_once(config, address, hold, update):
    host = config["hostname"].rstrip(".") + "."
    instance = instance_name(config)
    names = {instance}
    if host.casefold() == "vouchertracker.local.":
        names.update(("Voucher Tracker." + SERVICE_TYPE, "vouchertracker." + SERVICE_TYPE))
    with Zeroconf(interfaces=[address], ip_version=IPVersion.V4Only) as responder:
        for name in sorted(names):
            peer = responder.get_service_info(SERVICE_TYPE, name, timeout=1600)
            if peer and peer.server and peer.server.casefold() == host.casefold():
                if any(other != address for other in peer.parsed_addresses()):
                    update("waiting_for_old_server")
                    return
        record = ServiceInfo(SERVICE_TYPE, instance, server=host, parsed_addresses=[address],
                             port=config["port"], properties={"path": "/login"})
        try:
            responder.register_service(record, allow_name_change=False)
        except NonUniqueNameException:
            update("waiting_for_old_server")
            return
        try:
            update("advertising")
            hold()
        finally:
            responder.unregister_service(record)


def serve(config, probe, report):
    while True:
        try:
            address = office_address(config, probe)
            if address is None:
                report("waiting_for_office_network")
            else:
                publish_once(config, address, lambda: monitor(config, address, probe, report), report)
        except Exception as error:
            # A failed profile check or responder must not take down the scheduled task.
            report("retrying", type(error).__name__)
        time.sleep(4)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("settings", type=Path, nargs="?" if ADAPTER else None,
                        default=Path(__file__).with_name("discovery-settings.json"))
    args = parser.parse_args()
    config = json.loads(args.settings.read_text(encoding="utf-8-sig"))
    root = args.settings.parent / "logs"
    root.mkdir(exist_ok=True)
    report = Reporter(root, config["hostname"])
    probe = ProfileProbe(config["profile"])
    try:
        report("starting")
        serve(config, probe, report)
    finally:
        probe.close()
        report.close()


if __name__ == "__main__":
    main()
