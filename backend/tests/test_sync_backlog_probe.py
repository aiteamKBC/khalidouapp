"""The support probe must classify a backlog without exposing or altering it."""

import hashlib
import json
import os
from pathlib import Path
import shutil
import sqlite3
import subprocess
from uuid import uuid4

import pytest


pytestmark = pytest.mark.skipif(os.name != "nt", reason="Uses the Windows SQLite support probe")
SCRIPT = Path(__file__).resolve().parents[2] / "scripts/support/inspect-sync-backlog.ps1"


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def probe(tmp_path, profile, extra=()):
    temporary = tmp_path / "temporary"
    temporary.mkdir(exist_ok=True)
    return subprocess.run(
        [shutil.which("powershell.exe"), "-NoProfile", "-ExecutionPolicy", "Bypass",
         "-File", str(SCRIPT), "-ProfileDirectory", str(profile), *extra],
        env={**os.environ, "TEMP": str(temporary), "TMP": str(temporary)},
        capture_output=True, text=True, timeout=30,
    ), temporary


def test_readonly_sync_probe_classifies_legacy_records_without_exposing_or_altering_them(tmp_path):
    profile = tmp_path / "profile"
    profile.mkdir()
    owner = [str(uuid4()) for _ in range(3)]
    identity = profile / "identity.json"
    identity.write_text(json.dumps(dict(zip(
        ["companyId", "employeeId", "deviceId", "employeeName", "encryptedDeviceToken"],
        [*owner, "PRIVATE EMPLOYEE", "PRIVATE TOKEN"],
    ))), encoding="utf-8")
    database = profile / "offline.sqlite"
    current = json.dumps(owner, separators=(",", ":"))
    with sqlite3.connect(database) as con:
        con.executescript("""
            create table pending_events (owner_key text, status text);
            create table pending_screenshots (owner_key text, status text, metadata_json text);
            create table local_sessions (owner_key text, synced_at text);
        """)
        con.execute("insert into pending_events values (?, 'pending')", (current,))
        con.execute("insert into pending_events values (?, 'failed')", ("another private owner",))
        for number in range(83):
            metadata = {"private_note": "PRIVATE SCREENSHOT METADATA"}
            if number < 24:
                metadata["sessionId"] = str(uuid4())
            elif number < 41:
                metadata["localSessionId"] = str(uuid4())
            con.execute("insert into pending_screenshots values (null, 'failed', ?)", (json.dumps(metadata),))
        con.execute("insert into local_sessions values (null, null)")
    before = digest(database), digest(identity)
    result, temporary = probe(tmp_path, profile)
    assert result.returncode == 0, result.stderr
    report = json.loads(result.stdout)
    assert report["read_only"] is True
    assert report["recovery_performed"] is False
    assert report["has_current_sign_in"] is True
    groups = {(row["kind"], row["ownership"]): row["count"] for row in report["pending_record_groups"]}
    assert groups == {
        ("pending_events", "current_sign_in"): 1,
        ("pending_events", "earlier_sign_in"): 1,
        ("pending_screenshots", "unverified"): 83,
        ("local_sessions", "unverified"): 1,
    }
    assert report["unverified_screenshot_references"] == {
        "inspected": 83, "with_server_session": 24, "with_local_session": 17,
        "without_session_reference": 42, "unreadable_metadata": 0, "scan_limit": 1000,
    }
    assert "PRIVATE" not in result.stdout
    assert all(value not in result.stdout for value in owner)
    assert (digest(database), digest(identity)) == before
    assert list(temporary.iterdir()) == []
    # The probe has no output-file option that could overwrite its input.
    rejected, _ = probe(tmp_path, profile, ("-ResultPath", str(database)))
    assert rejected.returncode != 0
    assert (digest(database), digest(identity)) == before
    assert list(temporary.iterdir()) == []
    summary, _ = probe(tmp_path, profile, ("-Summary",))
    assert summary.returncode == 0, summary.stderr
    assert summary.stdout.strip() == "KH_SYNC CURRENT=1 PREVIOUS=1 UNKNOWN=84 E=0 P=83 S=1 SR=24 LR=17 NR=42 BAD=0"
    assert (digest(database), digest(identity)) == before
    assert list(temporary.iterdir()) == []


def test_unreadable_database_is_preserved_and_only_the_probes_copy_is_removed(tmp_path):
    profile = tmp_path / "profile"
    profile.mkdir()
    database = profile / "offline.sqlite"
    database.write_bytes(b"not a SQLite database; retain this evidence")
    before = digest(database)
    result, temporary = probe(tmp_path, profile)
    assert result.returncode != 0
    assert digest(database) == before
    assert list(temporary.iterdir()) == []
