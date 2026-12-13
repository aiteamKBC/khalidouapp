"""Independent regressions for advisory review and optional isolated local setup."""
import importlib.util
import json
from pathlib import Path
import shutil
import subprocess
import sys

import pytest

ROOT = Path(__file__).resolve().parents[2]


def load(name):
    spec = importlib.util.spec_from_file_location(name, ROOT / "scripts" / (name + ".py"))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_advisory_detects_a_sleep_guard_change_and_explains_the_risk(tmp_path):
    guard = load("check_protected_rules")
    file = tmp_path / "trackingTick.ts"
    file.write_bytes(b"export const MAX_TRACKING_TICK_MS = 60000;\n")
    rule = {"id": "R01", "paths": ["trackingTick.ts"], "risk_ar": "احتساب النوم شغل"}
    manifest = {"rules": [rule], "files": {"trackingTick.ts": {"rule": "R01", "sha256": guard.digest(file)}}}
    file.write_bytes(b"export const MAX_TRACKING_TICK_MS = 60000;\r\n")
    assert guard.violations(tmp_path, manifest) == []
    file.write_bytes(b"export const MAX_TRACKING_TICK_MS = 999999999;\n")
    issues = guard.violations(tmp_path, manifest)
    assert len(issues) == 1 and "R01" in issues[0] and "احتساب النوم شغل" in issues[0]
    assert issues[0].startswith("WARNING [R01]")


def test_advisory_detects_deletion_new_policy_modules_and_proposed_paths(tmp_path):
    guard = load("check_protected_rules")
    folder = tmp_path / "rules"; folder.mkdir()
    file = folder / "clock.ts"; file.write_text("monotonic")
    rule = {"id": "R02", "paths": ["rules/**"], "risk_ar": "ساعات غير صحيحة"}
    manifest = {"rules": [rule], "files": {"rules/clock.ts": {"rule": "R02", "sha256": guard.digest(file)}}}
    assert guard.violations(tmp_path, manifest, ["rules/new.ts"])
    file.unlink(); (folder / "new.ts").write_text("alternate clock")
    issues = guard.violations(tmp_path, manifest)
    assert len(issues) == 2
    assert any("missing" in issue for issue in issues) and any("new file" in issue for issue in issues)


@pytest.mark.parametrize("proposed_paths", [False, True])
def test_sensitive_changes_warn_without_blocking_the_command(monkeypatch, tmp_path, capsys, proposed_paths):
    guard = load("check_protected_rules")
    file = tmp_path / "trackingTick.ts"
    file.write_text("before", encoding="utf8")
    manifest = {
        "rules": [{"id": "R01", "paths": [file.name], "risk_ar": "احتساب النوم شغل"}],
        "files": {file.name: {"rule": "R01", "sha256": guard.digest(file)}},
    }
    reference = tmp_path / "reference.json"
    reference.write_text(json.dumps(manifest), encoding="utf8")
    file.write_text("after", encoding="utf8")
    monkeypatch.setattr(guard, "ROOT", tmp_path)
    monkeypatch.setattr(guard, "MANIFEST", reference)
    monkeypatch.setattr(guard.sys, "argv", ["check_protected_rules.py"] +
                        (["--paths", file.name] if proposed_paths else []))

    assert guard.main() == 0
    output = capsys.readouterr().out
    assert "WARNING [R01]" in output and "احتساب النوم شغل" in output
    assert "do not block" in output
    assert "BLOCKED" not in output and "passed" not in output
    assert file.read_text(encoding="utf8") == "after"
    assert json.loads(reference.read_text(encoding="utf8")) == manifest


@pytest.mark.parametrize("reference_content", [None, "not json", "{}"])
def test_unavailable_advisory_reference_warns_without_claiming_unchanged_files(
    monkeypatch, tmp_path, capsys, reference_content,
):
    guard = load("check_protected_rules")
    reference = tmp_path / "reference.json"
    if reference_content is not None:
        reference.write_text(reference_content, encoding="utf8")
    monkeypatch.setattr(guard, "ROOT", tmp_path)
    monkeypatch.setattr(guard, "MANIFEST", reference)
    monkeypatch.setattr(guard.sys, "argv", ["check_protected_rules.py"])

    assert guard.main() == 0
    output = capsys.readouterr().out
    assert "WARNING" in output and "comparison unavailable" in output
    assert "no differences" not in output and "passed" not in output


def test_proposed_path_outside_the_repository_is_reported_without_inspection(tmp_path):
    guard = load("check_protected_rules")
    issues = guard.violations(tmp_path, {"rules": [], "files": {}}, ["../outside.ts"])
    assert len(issues) == 1 and "WARNING" in issues[0] and "not inspected" in issues[0]


def test_quality_runner_shows_advisories_and_continues_to_independent_checks(tmp_path):
    scripts = tmp_path / "scripts"
    scripts.mkdir()
    for name in ["check_protected_rules.py", "quality_report.py", "test_khaliduo.py", "e2e_port_config.py"]:
        shutil.copyfile(ROOT / "scripts" / name, scripts / name)
    (scripts / "check_architecture.py").write_text(
        "raise SystemExit('INDEPENDENT_CHECK_FAILED')\n", encoding="utf8",
    )
    (tmp_path / "trackingTick.ts").write_text("changed", encoding="utf8")
    reference = tmp_path / ".github/protected-rules.json"
    reference.parent.mkdir()
    reference.write_text(json.dumps({
        "rules": [{"id": "R01", "paths": ["trackingTick.ts"], "risk_ar": "احتساب النوم شغل"}],
        "files": {"trackingTick.ts": {"rule": "R01", "sha256": "0" * 64}},
    }), encoding="utf8")
    subprocess.run(["git", "init", "-q", str(tmp_path)], check=True)
    subprocess.run(["git", "-C", str(tmp_path), "add", "."], check=True)

    result = subprocess.run(
        [sys.executable, str(scripts / "test_khaliduo.py"), "--suite", "unit", "--seed", "1"],
        cwd=tmp_path, capture_output=True, text=True, encoding="utf8", timeout=30,
    )
    assert result.returncode == 1
    assert "WARNING [R01]" in result.stdout and "احتساب النوم شغل" in result.stdout
    assert "INDEPENDENT_CHECK_FAILED" in result.stdout
    report, = (tmp_path / "test-reports").glob("*/summary.json")
    summary = json.loads(report.read_text(encoding="utf8"))
    assert summary["status"] == "failed"
    assert [(step["name"], step["status"]) for step in summary["steps"]] == [
        ("protected-rules", "passed"), ("architecture", "failed"),
    ]


def test_local_environment_ignores_real_database_mail_and_api_values(monkeypatch, tmp_path):
    dev = load("local_dev")
    monkeypatch.setattr(dev, "LOCAL", tmp_path)
    monkeypatch.setenv("DATABASE_URL", "postgresql://secret@real-server/company")
    monkeypatch.setenv("APP_ENV", "production")
    monkeypatch.setenv("SMTP_PASSWORD", "real-mail-secret")
    monkeypatch.setenv("GRAPH_CLIENT_SECRET", "real-graph-secret")
    monkeypatch.setenv("VITE_API_BASE_URL", "https://real-server/api/v1")
    monkeypatch.setenv("DOCKER_HOST", "ssh://real-server")
    values = {key: "local-value-" + "x" * 32 for key in ["db", "jwt", "device", "salary"]}
    env = dev.environment(values)
    assert env["APP_ENV"] == "development"
    assert "@127.0.0.1:55434/khaliduo_local" in env["DATABASE_URL"]
    assert env["VITE_API_BASE_URL"] == "http://127.0.0.1:8020/api/v1"
    assert env["SMTP_PASSWORD"] == env["GRAPH_CLIENT_SECRET"] == ""
    assert "DOCKER_HOST" not in env
    assert not any("real-" in value for value in env.values())


def test_local_state_reuses_credentials_without_rotating_or_resetting_data(monkeypatch, tmp_path):
    dev = load("local_dev")
    monkeypatch.setattr(dev, "ROOT", tmp_path)
    monkeypatch.setattr(dev, "LOCAL", tmp_path / ".local-dev")
    original = dev.state(create=True)
    assert dev.state(create=True) == original
    (dev.LOCAL / "state.json").write_text("{}")
    with pytest.raises(RuntimeError, match="instead of rotating"):
        dev.state(create=True)


def test_stopping_local_postgres_requires_matching_cluster_and_port(monkeypatch, tmp_path):
    dev = load("local_dev")
    monkeypatch.setattr(dev, "WINDOWS", True)
    monkeypatch.setattr(dev, "LOCAL", tmp_path)
    data = tmp_path / "postgres"; data.mkdir()
    (data / "postmaster.pid").write_text(f"123\n{data}\n0\n5432\n")
    calls = []
    class Result:
        returncode = 0
    def portable(*args):
        calls.append(args); return Result()
    monkeypatch.setattr(dev, "portable", portable)
    with pytest.raises(RuntimeError, match="identity/port differs"):
        dev.database({}, stop=True)
    assert calls == [("pg_ctl", "-D", data, "status")]


def test_local_setup_refuses_a_remote_docker_context_before_any_write(monkeypatch, tmp_path):
    dev = load("local_dev")
    monkeypatch.setattr(dev, "WINDOWS", False)
    monkeypatch.setattr(dev, "LOCAL", tmp_path)
    monkeypatch.setattr(dev.shutil, "which", lambda _: "/usr/bin/docker")
    monkeypatch.setattr(dev.subprocess, "check_output", lambda *args, **kwargs:
                        '[{"Endpoints":{"docker":{"Host":"ssh://company-server"}}}]')
    monkeypatch.setattr(dev, "run", lambda *args, **kwargs: pytest.fail("Remote Docker must never be called"))
    values = {key: "local-" + "x" * 40 for key in ["db", "jwt", "device", "salary"]}
    with pytest.raises(RuntimeError, match="local daemon"):
        dev.database(values)
    assert not (tmp_path / "postgres.env").exists()


def test_setup_keeps_an_incompatible_existing_virtualenv_intact(monkeypatch, tmp_path):
    dev = load("local_dev")
    backend = tmp_path / "backend"; backend.mkdir()
    binary = backend / ".venv/Scripts/python.exe"; binary.parent.mkdir(parents=True); binary.write_text("existing")
    monkeypatch.setattr(dev, "BACKEND", backend)
    monkeypatch.setattr(dev, "PYTHON", binary)
    monkeypatch.setattr(dev, "require_tools", lambda: None)
    monkeypatch.setattr(dev, "state", lambda **kwargs: {})
    monkeypatch.setattr(dev.subprocess, "check_output", lambda *args, **kwargs: "[3,11]")
    monkeypatch.setattr(dev, "run", lambda *args, **kwargs: pytest.fail("Existing environment must not be modified"))
    with pytest.raises(RuntimeError, match="Python 3.12"):
        dev.setup()
    assert binary.read_text() == "existing"
