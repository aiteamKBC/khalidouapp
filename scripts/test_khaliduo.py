"""One entry point for generated scenarios, UI, network chaos and authenticated load."""

import argparse
import glob
import json
import os
import secrets
import shutil
import subprocess
import sys
import time
from datetime import UTC, datetime
from pathlib import Path

from quality_report import fingerprint, business_contracts
from e2e_port_config import port_layout

ROOT = Path(__file__).resolve().parents[1]
WINDOWS = os.name == "nt"


def main():
    # GitHub's Windows console may use a legacy code page even when subprocess
    # logs are UTF-8. Preserve the original failure instead of failing to print it.
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--profile", choices=["quick", "nightly"], default="quick")
    parser.add_argument("--suite", choices=["all", "unit", "integration", "load", "native"], default="all")
    parser.add_argument("--seed", type=int, default=secrets.randbelow(2**31))
    parser.add_argument("--install-tools", action="store_true")
    parser.add_argument("--include-sleep", action="store_true")
    args = parser.parse_args()
    ports = port_layout()
    name = datetime.now(UTC).strftime("%Y%m%d-%H%M%S-%f") + f"-{args.seed}"
    report = ROOT / "test-reports" / name
    report.mkdir(parents=True, exist_ok=False)
    initial_source = fingerprint()
    result = {"profile": args.profile, "suite": args.suite, "seed": args.seed, "status": "running", "steps": [], "source_fingerprint": initial_source, "e2e_port_offset": ports["offset"]}
    env = dict(os.environ, KHALIDUO_TEST_PROFILE=args.profile, FC_SEED=str(args.seed), PYTHONUTF8="1",
               KHALIDUO_TEST_PYTHON=sys.executable, E2E_WEB_MODE="production", KHALIDUO_E2E_TASK_POINTS="false",
               KHALIDUO_E2E_AUCTION_HOUSES="false")
    node = shutil.which("node")
    npm = shutil.which("npm.cmd" if WINDOWS else "npm")
    npx = shutil.which("npx.cmd" if WINDOWS else "npx")
    stack_up = False

    def save():
        (report / "summary.json").write_text(json.dumps(result, indent=2), encoding="utf-8")

    def step(label, command, cwd=ROOT, extra=None, timeout=1800, show_output=False):
        if any(value is None for value in command):
            raise RuntimeError(f"A required executable is missing for {label}")
        log = report / (label + ".log")
        print(f"[quality] {label} (seed {args.seed})", flush=True)
        started = time.monotonic()
        with log.open("w", encoding="utf-8") as output:
            proc = subprocess.run(command, cwd=cwd, env={**env, **(extra or {})},
                                  stdout=output, stderr=subprocess.STDOUT, timeout=timeout)
        result["steps"].append({"name": label, "status": "passed" if proc.returncode == 0 else "failed",
                                "seconds": round(time.monotonic() - started, 2), "exit_code": proc.returncode,
                                "log": log.name})
        save()
        if proc.returncode or show_output:
            print(log.read_text(encoding="utf-8", errors="replace")[-9000:], flush=True)
        if proc.returncode:
            raise RuntimeError(f"{label} failed; see {log}")
        print(f"[quality] {label}: passed", flush=True)

    def check_harness():
        step("e2e-harness", [node, "--test", "--test-reporter=spec", "--test-reporter=junit",
             "--test-reporter-destination=stdout", f"--test-reporter-destination={report / 'e2e-harness.xml'}",
             str(ROOT / "e2e/lib/port-layout.test.mjs")])

    try:
        step("protected-rules", [sys.executable, str(ROOT / "scripts/check_protected_rules.py")], show_output=True)
        if args.suite == "native":
            shell = shutil.which("powershell.exe" if WINDOWS else "pwsh")
            command = [shell, "-NoProfile", "-File", str(ROOT / "e2e/native/Test-WindowsTime.ps1"), "-Report", str(report / "native.json")]
            if args.include_sleep:
                command.append("-IncludeSleep")
            step("native-windows", command)
        if args.suite in ("all", "unit"):
            step("architecture", [sys.executable, str(ROOT / "scripts/check_architecture.py")])
            step("backend-static", [sys.executable, "-m", "ruff", "check", "--select", "F821", "app"], ROOT / "backend")
            check_harness()
            # One worker needs longer than this step and the hosted job allow.
            step("backend", [sys.executable, "-m", "pytest", "-q", "-n", "auto", "--maxprocesses=14", f"--hypothesis-seed={args.seed}",
                             f"--junitxml={report / 'backend.xml'}"], ROOT / "backend",
                 {"APP_ENV": "testing", "DATABASE_URL": "sqlite:///:memory:"})
            files = sorted(glob.glob(str(ROOT / "frontend/desktop-agent/tests/*.test.ts")))
            step("desktop", [node, "--test", "--test-reporter=spec", "--test-reporter=junit",
                             "--test-reporter-destination=stdout", f"--test-reporter-destination={report / 'desktop.xml'}", *files], ROOT / "frontend/desktop-agent")
            step("desktop-lint", [npm, "run", "lint"], ROOT / "frontend/desktop-agent")
            dashboard = ROOT / "frontend/admin-dashboard"
            step("dashboard-types", [node, str(dashboard / "node_modules/typescript/bin/tsc"), "--noEmit"], dashboard)
            files = sorted(glob.glob(str(dashboard / "src/lib/*.test.ts")))
            files.append(str(dashboard / "src/components/employee-workspace/adapters.test.ts"))
            files.append(str(dashboard / "src/features/task-delivery/allocations.test.ts"))
            files.extend(sorted(glob.glob(str(dashboard / "src/features/assessments/*.test.ts"))))
            files.extend(sorted(glob.glob(str(dashboard / "src/features/auction-houses/*.test.ts"))))
            files.extend(sorted(glob.glob(str(dashboard / "scripts/*.test.mjs"))))
            step("dashboard", [node, "--test", "--test-reporter=spec", "--test-reporter=junit",
                               "--test-reporter-destination=stdout", f"--test-reporter-destination={report / 'dashboard.xml'}", *files], dashboard)
            step("web-asset-build", [node, str(ROOT / "e2e/tools/web_asset_contract.ts"), str(report), sys.executable])
        if args.suite in ("all", "integration", "load"):
            if args.suite != "all":
                check_harness()
            if args.install_tools:
                step("tools", [sys.executable, str(ROOT / "e2e/tools/setup.py")])
                step("browser", [npx, "playwright", "install", "chromium"], ROOT / "e2e")
            # Electron 43 downloads its native runtime on first CLI use. The
            # Playwright executablePath bypasses that CLI, so install explicitly.
            step("electron-runtime", [node, str(ROOT / "frontend/desktop-agent/node_modules/electron/install.js")])
            step("desktop-build", [npm, "run", "build"], ROOT / "frontend/desktop-agent", {
                "VITE_API_BASE_URL": f"http://127.0.0.1:{ports['proxy']}/api/v1",
                "KHALIDUO_EMPLOYEE_PORTAL_URL": f"http://127.0.0.1:{ports['web']}/employee",
            })
            step("stack-start", [node, str(ROOT / "e2e/lib/up.ts")])
            stack_up = True
            step("postgres-contract", [node, str(ROOT / "e2e/lib/contracts.ts")], extra={"KHALIDUO_PG_REPORT": str(report / "postgres-http.xml")})
            if args.suite != "load":
                projects = ["desktop", "chaos"] if args.profile == "quick" else ["desktop", "chaos", "web", "journey"]
                step("playwright", [npx, "playwright", "test", *[f"--project={p}" for p in projects]], ROOT / "e2e",
                     {"E2E_REUSE_STACK": "1"}, timeout=3600)
                shutil.copyfile(ROOT / "e2e/test-results/results.xml", report / "playwright.xml")
                if args.profile == "quick":
                    step("hci-browser", [npx, "playwright", "test", "--project=web", "web/workspaces.spec.ts", "web/hci-delivery.spec.ts",
                                          "web/assessments.spec.ts", "web/candidates.spec.ts"], ROOT / "e2e",
                         {"E2E_REUSE_STACK": "1"}, timeout=900)
                    shutil.copyfile(ROOT / "e2e/test-results/results.xml", report / "hci-browser.xml")
                    step("screenshot-history-browser", [npx, "playwright", "test", "--project=web", "web/screenshot-history.spec.ts"], ROOT / "e2e",
                         {"E2E_REUSE_STACK": "1"}, timeout=300)
                    shutil.copyfile(ROOT / "e2e/test-results/results.xml", report / "screenshot-history-browser.xml")
                else:
                    # The nightly web project already executed these contracts.
                    shutil.copyfile(report / "playwright.xml", report / "hci-browser.xml")
            if args.suite in ("all", "load"):
                step("load", [node, str(ROOT / "e2e/lib/load.ts")], extra={"KHALIDUO_K6_REPORT": str(report / "k6.json")})
            if args.suite in ("all", "integration"):
                step("task-delivery-enable", [node, str(ROOT / "e2e/lib/task-delivery.ts")])
                step("task-delivery-browser", [npx, "playwright", "test", "web/task-delivery.spec.ts",
                     "web/task-delivery-release.spec.ts", "desktop/task-inbox.spec.ts"], ROOT / "e2e",
                     {"E2E_REUSE_STACK": "1"}, timeout=1800)
                shutil.copyfile(ROOT / "e2e/test-results/results.xml", report / "task-delivery-browser.xml")
                # Integration CI also requires executed scenarios; skipped
                # opt-in cases cannot satisfy this stage.
                points_coverage = business_contracts(report, filenames={"task-delivery-browser.xml"})
                result["steps"].append({"name": "task-delivery-contracts", "status": "passed", "contracts": points_coverage})
                save()
                # Spec 023: with auction houses on, then off again over what the first run left behind.
                # The off run repeats the older points specs, which have to pass as they did before.
                for state, specs in (
                    ("on", ["web/auction-houses.spec.ts", "web/auction-houses-work.spec.ts", "web/auction-houses-points.spec.ts",
                            "web/auction-houses-pages.spec.ts", "web/auction-houses-columns.spec.ts",
                            "desktop/auction-houses.spec.ts", "desktop/auction-houses-screens.spec.ts",
                            "desktop/auction-houses-manager-view.spec.ts"]),
                    ("off", ["web/auction-houses-off.spec.ts", "desktop/auction-houses-off.spec.ts",
                             "web/task-delivery.spec.ts", "desktop/task-inbox.spec.ts"]),
                ):
                    step(f"auction-houses-{state}", [node, str(ROOT / "e2e/lib/houses.ts"), state])
                    step(f"auction-houses-{state}-browser", [npx, "playwright", "test", *specs], ROOT / "e2e",
                         {"E2E_REUSE_STACK": "1"}, timeout=2700)
                    shutil.copyfile(ROOT / "e2e/test-results/results.xml", report / f"auction-houses-{state}-browser.xml")
                houses_coverage = business_contracts(report, filenames={"auction-houses-on-browser.xml", "auction-houses-off-browser.xml"})
                result["steps"].append({"name": "auction-houses-contracts", "status": "passed", "contracts": houses_coverage})
                save()
        if args.suite == "all":
            coverage = business_contracts(report)
            (report / "business-contracts.json").write_text(json.dumps(coverage, indent=2), encoding="utf-8")
            result["steps"].append({"name": "business-contracts", "status": "passed", "contracts": coverage})
        result["status"] = "passed"
    except (Exception, KeyboardInterrupt) as error:
        result["status"] = "failed"
        result["error"] = str(error)
        print(f"[quality] {error}", flush=True)
    finally:
        if stack_up:
            # The next start of the stack empties its folder; what the database said belongs to this run.
            database_log = ROOT / "e2e/.runtime/logs/postgres.log"
            if database_log.is_file():
                shutil.copyfile(database_log, report / "postgres.log")
            try:
                step("stack-stop", [node, str(ROOT / "e2e/lib/down.ts")], extra={"E2E_REUSE_STACK": "0"}, timeout=60)
                if WINDOWS:
                    step("process-lifecycle", [node, str(ROOT / "e2e/tools/process_lifecycle.ts")], timeout=60)
            except Exception as error:
                result["status"] = "failed"
                result["cleanup_error"] = str(error)
        if result["status"] == "passed" and fingerprint() != initial_source:
            result["status"] = "failed"
            result["error"] = "Source changed while tests were running; rerun against the final source"
        save()
        print(f"[quality] Report: {report / 'summary.json'}", flush=True)
    return 0 if result["status"] == "passed" else 1


if __name__ == "__main__":
    raise SystemExit(main())
