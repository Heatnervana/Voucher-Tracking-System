"""Choose bounded recovery actions from GitHub job metadata. Never execute test logs."""
import json
import os
import subprocess
import sys
from pathlib import Path

SETUP = {"Checkout code", "Setup PHP", "Set up Node.js", "Install Playwright Chromium"}
AUDITS = {"Audit Composer dependencies": "composer", "Audit npm dependencies": "npm"}
GUIDANCE = {
    "Execute tests": "PHP tests failed. Open the first failed assertion and reproduce it with `php artisan test --filter=TestName` on the same PHP version.",
    "Run Playwright smoke tests": "Playwright failed. Check the first failing browser action and expected page state. Reproduce with the smoke-test fixture before changing any timeout.",
    "Run JavaScript unit tests": "Check the first failed JavaScript assertion with `node --test tests/voucher-forms.test.mjs tests/voucher-amounts.test.mjs`.",
    "Build frontend assets": "Run `npm ci` and `npm run build` separately on Node 24 to distinguish installation errors from a build failure.",
    "Install Composer dependencies": "Check the reported PHP extension or version constraint and run `composer check-platform-reqs --lock` on the failing PHP version.",
    "Verify the formatter on its minimum PHP version": "Check the isolated Pint lockfile against PHP 8.3 with `composer --working-dir=.github/tools/pint check-platform-reqs --lock`.",
    "Audit Composer dependencies": "Review advisories and registry connectivity for both the root and Pint projects with `composer audit --locked`.",
    "Audit npm dependencies": "Run `npm audit --audit-level=low` on Node 24. Review any required major version change manually.",
    "Check CI recovery decisions": "Check the failing Python recovery test before relying on automatic fixes.",
}
for step, script in (("Test Tailscale HTTPS configuration", "tailscale-https"),
                     ("Test office backup security", "office-backup-security"),
                     ("Test office runtime configuration", "office-runtime"),
                     ("Test office maintenance app", "office-maintenance")):
    GUIDANCE[step] = f"Reproduce the first failing Windows check with `./tests/{script}.test.ps1` in a clean Windows checkout."


def decide(run, jobs, repository, sha):
    trusted = (run.get("event") in ("push", "schedule") and run.get("head_branch") == "main"
               and run.get("path") == ".github/workflows/tests.yml" and run.get("conclusion") == "failure"
               and (run.get("head_repository") or {}).get("full_name") == repository
               and run.get("head_sha") == sha)
    actions, notes, failed = set(), [], set()
    for job in jobs:
        if job.get("conclusion") not in ("failure", "timed_out", "startup_failure"):
            continue
        steps = {s["name"] for s in job.get("steps") or [] if s.get("conclusion") == "failure"} or {"unknown"}
        failed.update(steps)
        for step in sorted(steps):
            guidance = GUIDANCE.get(step, "Inspect the first error and compare it with the last green run. No automatic fix is defined for this step.")
            if step in SETUP:
                guidance = f"{step} failed. Check the runner and download service if the problem persists."
            notes.append((int(job["id"]), guidance))
    if not failed:
        notes.append((None, "No failed step was reported. Inspect runner availability and workflow annotations."))
    elif trusted:
        actions.update(AUDITS[step] for step in failed if step in AUDITS)
        if failed <= SETUP and run.get("run_attempt") == 1:
            actions.add("retry")
    return actions, notes


def diagnose(summary):
    if os.environ["GITHUB_EVENT_NAME"] == "pull_request":
        run = {"event": "pull_request", "id": os.environ["GITHUB_RUN_ID"]}
    else:
        run = json.loads(Path(os.environ["GITHUB_EVENT_PATH"]).read_text(encoding="utf-8"))["workflow_run"]
    repository = os.environ["GITHUB_REPOSITORY"]
    jobs = [job for page in json.load(sys.stdin) for job in page["jobs"]]
    actions, notes = decide(run, jobs, repository, os.environ["GITHUB_SHA"])
    url = f"{os.environ['GITHUB_SERVER_URL']}/{repository}/actions/runs/{int(run['id'])}"
    print(f"### [Failed Tests run]({url})\n", file=summary)
    for job_id, message in notes:
        link = f"[Open job]({url}/job/{job_id})" if job_id else ""
        print(f"- {link} {message}", file=summary)
    if not actions:
        print("\nReview needed. No files changed and no automatic retry requested.", file=summary)
    with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as output:
        for action in sorted(actions):
            print(f"{action}=true", file=output)
            print(f"\nRequested action: **{action}**. Check the corresponding job for its result.", file=summary)


def npm_findings():
    result = subprocess.run(["npm", "audit", "--audit-level=low", "--json", "--ignore-scripts"],
                            stdout=subprocess.PIPE, text=True, check=False)
    try:
        report = json.loads(result.stdout)
        count = report["metadata"]["vulnerabilities"]["total"]
        if ("error" in report or type(count) is not int or count < 0 or result.returncode != int(count > 0)
                or not isinstance(report["vulnerabilities"], dict) or bool(count) != bool(report["vulnerabilities"])):
            raise ValueError
    except (KeyError, ValueError, TypeError) as error:
        raise RuntimeError("Incomplete npm audit. Check the registry and retry before updating.") from error
    return count


def repair_npm():
    if not npm_findings():
        return False
    for command in (["npm", "audit", "fix", "--package-lock-only", "--ignore-scripts"],
                    ["npm", "ci", "--ignore-scripts", "--no-audit", "--no-fund"]):
        if subprocess.run(command, check=False).returncode:
            raise RuntimeError("A compatible npm fix could not be verified. Review dependency constraints manually.")
    if npm_findings():
        raise RuntimeError("The updated lockfile still has advisories. Review fixed versions before changing constraints.")
    return True


if __name__ == "__main__":
    with open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as summary:
        if sys.argv[1:] == ["diagnose"]:
            diagnose(summary)
        elif sys.argv[1:] == ["npm"]:
            try:
                changed = repair_npm()
            except RuntimeError as error:
                print(f"### Manual review needed\n\n{error}", file=summary)
                sys.exit(str(error))
            print("npm install and audit checks passed." if changed else "npm audit is now clean. No update needed.", file=summary)
        else:
            sys.exit("Choose diagnose or npm.")
