"""Create private, atomic DB/config backups; never prune unrelated backups.

This is a local recovery copy. An independently secured off-server destination
and screenshot-storage backups are separate deployment requirements.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import subprocess
from datetime import UTC, datetime, timedelta
from pathlib import Path

from sqlalchemy.engine import make_url

from app.core.config import settings
from app.database.session import normalize_database_url
if __package__:
    from .hci_storage import archive_figures
else:
    from hci_storage import archive_figures

MARKER = "khaliduo-managed-database-backup-v1"


def backup(root: Path, environment_file: Path, keep_days: int) -> dict:
    os.umask(0o077)
    root = root.resolve()
    root.mkdir(mode=0o700, parents=True, exist_ok=True)
    root.chmod(0o700)
    stamp = datetime.now(UTC)
    folder = root / ("snapshot-" + stamp.strftime("%Y%m%dT%H%M%S.%fZ"))
    folder.mkdir(mode=0o700)
    temporary = folder / "database.partial"
    final = folder / "database.dump"
    url = make_url(normalize_database_url(settings.database_url))
    command = ["pg_dump", "--format=custom", "--file", str(temporary)]
    for option, value in [("--host", url.host), ("--port", url.port), ("--username", url.username)]:
        if value:
            command += [option, str(value)]
    command.append(url.database)
    environment = os.environ.copy()
    if url.password:
        environment["PGPASSWORD"] = url.password
    for field, name in [("sslmode", "PGSSLMODE"), ("channel_binding", "PGCHANNELBINDING")]:
        if url.query.get(field):
            environment[name] = url.query[field]
    environment["PGCONNECT_TIMEOUT"] = "20"
    result = subprocess.run(command, env=environment, capture_output=True, text=True, timeout=900)
    if result.returncode:
        raise RuntimeError("pg_dump failed; no completed backup was published")
    assert temporary.stat().st_size > 0
    check = subprocess.run(["pg_restore", "--list", str(temporary)], capture_output=True, text=True, timeout=30)
    if check.returncode or "TABLE DATA public daily_attendance" not in check.stdout:
        raise RuntimeError("Backup archive validation failed")
    temporary.chmod(0o600)
    os.replace(temporary, final)
    assert environment_file.is_file()
    # Recovery of encrypted salaries requires the original application keys.
    # Store the environment privately; never print it or copy it into Git.
    config_copy = folder / "application.env"
    shutil.copyfile(environment_file, config_copy)
    config_copy.chmod(0o600)
    figures = archive_figures(Path(settings.hci_content_storage_path), folder / "hci-figures.tar.gz")
    with final.open("rb") as handle:
        checksum = hashlib.file_digest(handle, "sha256").hexdigest()
    manifest = {"marker": MARKER, "created_at": stamp.isoformat(), "status": "complete",
                "database_file": "database.dump", "bytes": final.stat().st_size, "sha256": checksum,
                "archive_list_verified": True, "application_keys_backed_up_privately": True,
                "hci_figures": figures,
                "screenshot_binaries_included": False, "off_server_copy_created": False}
    (folder / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    removed = 0
    cutoff = stamp - timedelta(days=keep_days)
    for candidate in root.glob("snapshot-*"):
        if candidate == folder or candidate.is_symlink() or not candidate.is_dir():
            continue
        if candidate.resolve().parent != root:
            continue
        metadata = candidate / "manifest.json"
        if not metadata.is_file():
            continue
        old = json.loads(metadata.read_text(encoding="utf-8"))
        if (old.get("marker") == MARKER and old.get("status") == "complete"
            and datetime.fromisoformat(old["created_at"]) < cutoff):
            shutil.rmtree(candidate)
            removed += 1
    return {"status": "passed", "directory": str(folder), "bytes": manifest["bytes"],
            "sha256": checksum, "retention_days": keep_days, "owned_expired_backups_removed": removed,
            "archive_list_verified": True, "application_keys_backed_up_privately": True,
            "hci_figure_count": figures["file_count"], "hci_figures_backed_up_privately": True,
            "screenshot_binaries_included": False, "off_server_copy_created": False}


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--environment-file", type=Path, required=True)
    parser.add_argument("--keep-days", type=int, default=14)
    args = parser.parse_args()
    if args.keep_days < 2:
        raise ValueError("Keep at least two days of managed backups")
    print(json.dumps(backup(args.output, args.environment_file, args.keep_days)))


if __name__ == "__main__":
    main()
