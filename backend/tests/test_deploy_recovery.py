"""What the production deploy does when it fails: the recovery part of its script, on a throwaway Git repository.

The whole script is rehearsed on Linux by e2e/deploy/rehearse.sh. Here systemctl and curl are stand-ins.
"""

import os
import re
import shutil
import subprocess
from pathlib import Path

import pytest

SCRIPT = Path(__file__).resolve().parents[2] / "frontend/scripts/deploy-production.ps1"


def bash() -> str:
    if os.name != "nt":
        return shutil.which("bash") or pytest.fail("bash is needed")
    # On Windows a bare "bash" can be the one of WSL. The one of Git is beside git itself.
    core = Path(subprocess.check_output(["git", "--exec-path"], text=True).strip())
    return str(core.parents[2] / "bin/bash.exe")


def server_script() -> str:
    source = SCRIPT.read_text(encoding="utf-8")
    return re.search(r"^\$appDeployScript = @'\n(.*?)\n'@", source, re.S | re.M).group(1)


def git(folder: Path, *args: str) -> str:
    identity = ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "core.autocrlf=false"]
    return subprocess.check_output(["git", "-C", str(folder), *identity, *args], text=True).strip()


@pytest.fixture
def server(tmp_path):
    root = tmp_path / "app"
    root.mkdir()
    git(root, "init", "-q")
    (root / "code.txt").write_text("old\n")
    git(root, "add", ".")
    git(root, "commit", "-qm", "old")
    old = git(root, "rev-parse", "HEAD")
    (root / "code.txt").write_text("new\n")
    git(root, "commit", "-qam", "new")
    script = server_script()
    recovery = script[script.index("report_failed_migration() {") : script.index("trap restore_deploy_services EXIT")]

    def fail(**state) -> tuple[str, list[str]]:
        values = {
            "APP_ROOT": root.as_posix(), "DEPLOY_ID": "t", "OLD_RUNTIME": "", "OLD_COMMIT": old,
            "MIGRATION_LOG": (tmp_path / "migration.log").as_posix(), "API_NEEDS_RESTORE": 1,
            "RUNTIME_NEEDS_ROLLBACK": 0, "CODE_NEEDS_ROLLBACK": 1, "MIGRATION_FAILED": 1, **state,
        }  # fmt: skip
        calls = (tmp_path / "calls").as_posix()
        text = "set -euo pipefail\n" + "".join(f"{name}='{value}'\n" for name, value in values.items())
        text += f"systemctl() {{ echo \"$*\" >> '{calls}'; }}\ncurl() {{ :; }}\n{recovery}\n"
        text += "trap restore_deploy_services EXIT\nexit 7\n"
        result = subprocess.run([bash(), "-s"], input=text.encode(), capture_output=True, timeout=60)
        assert result.returncode == 7, result.stderr
        made = tmp_path / "calls"
        return result.stderr.decode(), made.read_text().split("\n")[:-1] if made.exists() else []

    fail.root, fail.old, fail.log = root, old, tmp_path / "migration.log"
    return fail


def test_a_failed_migration_puts_the_old_code_back_and_starts_the_api(server):
    server.log.write_text("INFO  Running upgrade 096 -> 097, one\nINFO  Running upgrade 097 -> 098, two\nboom\n")
    said, calls = server()
    assert git(server.root, "rev-parse", "HEAD") == server.old
    assert (server.root / "code.txt").read_text() == "old\n"
    assert "FAILED_MIGRATION=097 -> 098, two" in said
    assert "The database was not downgraded." in said and "DATABASE_REVISION=" in said
    assert calls == ["start khaliduo-api", "start khaliduo-healthcheck.timer"]


def test_after_the_migrations_the_new_code_stays(server):
    _, calls = server(CODE_NEEDS_ROLLBACK=0, MIGRATION_FAILED=0)
    assert (server.root / "code.txt").read_text() == "new\n"
    assert "start khaliduo-api" in calls


def test_a_local_change_on_the_server_is_kept_and_nothing_starts_on_the_wrong_code(server):
    (server.root / "code.txt").write_text("changed by hand\n")
    said, calls = server()
    assert (server.root / "code.txt").read_text() == "changed by hand\n"
    assert "THE OLD CODE COULD NOT BE PUT BACK" in said and server.old in said
    assert calls == []


def test_the_script_never_downgrades_and_keeps_the_new_code_only_after_the_migrations():
    script = server_script()
    assert "downgrade" not in script.replace("was not downgraded", "")
    order = [
        'OLD_COMMIT="$(git rev-parse HEAD)"', "CODE_NEEDS_ROLLBACK=1", "git merge --ff-only origin/main",
        "alembic upgrade head", "MIGRATION_FAILED=1\n", "\nCODE_NEEDS_ROLLBACK=0\n\"$APP_ROOT", "compileall",
    ]  # fmt: skip
    places = [script.index(step) for step in order]
    assert places == sorted(places)


def test_the_workflow_runs_this_same_script():
    workflow = (SCRIPT.parents[2] / ".github/workflows/deploy-production.yml").read_text(encoding="utf-8")
    assert "frontend/scripts/deploy-production.ps1" in workflow and "$appDeployScript = @'" in workflow
