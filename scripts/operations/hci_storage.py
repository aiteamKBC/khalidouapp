"""Private immutable HCI figure storage preparation and backup (no source content logging)."""

from __future__ import annotations

import argparse
import hashlib
import os
import tarfile
from pathlib import Path


def archive_figures(source: Path, destination: Path) -> dict:
    """Files are written before their DB commit and never changed/deleted by HCI.

    Run after pg_dump: all figures referenced by that dump remain available. Later
    immutable uploads can be extra archive entries, never missing referenced data.
    Refuse symbolic links rather than following external private paths.
    """
    if source.is_symlink():
        raise ValueError("HCI storage must not be a symbolic link")
    source = source.resolve()
    temporary = destination.with_suffix(".partial")
    files, size = 0, 0
    with tarfile.open(temporary, "w:gz") as archive:
        if source.exists():
            if not source.is_dir():
                raise ValueError("HCI storage must be a directory")
            for entry in sorted(source.rglob("*")):
                if entry.is_symlink() or not entry.resolve().is_relative_to(source):
                    raise ValueError("HCI storage contains an unsupported link")
                if entry.is_dir():
                    continue
                if not entry.is_file():
                    raise ValueError("HCI storage contains an unsupported file")
                # Incomplete upload files are not DB references.
                if entry.name.endswith((".partial", ".pending")):
                    continue
                archive.add(
                    entry, arcname=entry.relative_to(source).as_posix(), recursive=False
                )
                files += 1
                size += entry.stat().st_size
    temporary.chmod(0o600)
    with temporary.open("r+b") as handle:
        handle.flush()
        os.fsync(handle.fileno())
        checksum = hashlib.file_digest(handle, "sha256").hexdigest()
    os.replace(temporary, destination)
    return {
        "file": destination.name,
        "file_count": files,
        "source_bytes": size,
        "sha256": checksum,
    }


def prepare(source: Path, owner: str) -> None:
    if source.is_symlink():
        raise ValueError("HCI storage must not be a symbolic link")
    source = source.resolve()
    source.mkdir(mode=0o700, parents=True, exist_ok=True)
    source.chmod(0o700)
    if os.name == "posix":
        import pwd

        account = pwd.getpwnam(owner)
        os.chown(source, account.pw_uid, account.pw_gid)


if __name__ == "__main__":
    from app.core.config import settings

    parser = argparse.ArgumentParser()
    parser.add_argument("--prepare", action="store_true", required=True)
    parser.add_argument("--owner", default="www-data")
    args = parser.parse_args()
    prepare(Path(settings.hci_content_storage_path), args.owner)
    print("HCI_PRIVATE_STORAGE_READY")
