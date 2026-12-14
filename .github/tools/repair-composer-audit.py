"""Prepare lockfile-only fixes for advisories in the application's Composer projects."""
import json
import os
import re
import subprocess
import sys

PROJECTS = (".", ".github/tools/pint")
PACKAGE = re.compile(r"[a-z0-9][a-z0-9_.-]*/[a-z0-9][a-z0-9_.-]*")


def composer(directory, *args, capture=False):
    return subprocess.run(
        ["composer", f"--working-dir={directory}", "--no-interaction", "--no-plugins", *args],
        stdout=subprocess.PIPE if capture else None, text=True, check=False,
    )


def affected_packages(directory):
    result = composer(directory, "audit", "--locked", "--format=json", capture=True)
    try:
        report = json.loads(result.stdout)
        advisories = report["advisories"]
    except (ValueError, KeyError, TypeError) as error:
        raise RuntimeError(f"Could not read the audit for `{directory}`. Check registry connectivity and retry.") from error
    if report.get("unreachable-repositories"):
        raise RuntimeError(f"Incomplete audit for `{directory}`. Retry after the registry is reachable.")
    if result.returncode == 0 and advisories in ({}, []):
        return []
    if (result.returncode != 1 or not isinstance(advisories, dict) or not advisories
            or not all(PACKAGE.fullmatch(name) for name in advisories)):
        raise RuntimeError(f"Review the output of `composer --working-dir={directory} audit --locked` before updating.")
    return sorted(advisories)


def prepare():
    repaired = []
    for directory in PROJECTS:
        packages = affected_packages(directory)
        if not packages:
            continue
        names = " ".join(packages)
        print(f"Updating {names} in {directory}", flush=True)
        result = composer(directory, "update", "--minimal-changes", "--no-install", "--no-scripts", *packages)
        if result.returncode:
            raise RuntimeError(f"Composer could not update `{names}` in `{directory}`. Review the resolver output and PHP version constraints.")
        if affected_packages(directory):
            raise RuntimeError(f"The new lockfile in `{directory}` still has advisories. Check the fixed versions before changing constraints.")
        repaired.append(f"`{directory}`: {names}")
    return repaired


if __name__ == "__main__":
    with open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as summary:
        try:
            fixes = prepare()
        except RuntimeError as error:
            print(f"### Manual review needed\n\n{error}", file=summary)
            sys.exit(str(error))
        print("### Composer audit\n", file=summary)
        for fix in fixes:
            print(f"- {fix}", file=summary)
        if not fixes:
            print("Both current lockfiles passed. No repair branch is needed.", file=summary)
