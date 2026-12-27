"""Files that travel with a new task, a bid or a delivery: read with a limit, kept private, removed
on failure."""

import logging
import os
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path
from typing import BinaryIO
from uuid import UUID, uuid4

from app.core.config import settings
from app.core.exceptions import ApiError
from app.services.task_attachments import (
    MAX_TASK_ATTACHMENT_BYTES,
    clean_file_name,
    clean_media_type,
)
from app.storage.local import sync_parent_directories

MEGABYTE = 1024 * 1024
# Folders beside the screenshots, outside anything the web server serves.
TASK_FILES = "task-attachments"
BID_FILES = "bid-attachments"
DELIVERY_FILES = "delivery-files"
MAX_FILE_MB = MAX_TASK_ATTACHMENT_BYTES // MEGABYTE
logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class Upload:
    filename: str | None
    content_type: str | None
    file: BinaryIO

    def read(self, limit: int) -> bytes:
        """At most one byte over the limit: enough to know that it is too large."""
        return self.file.read(limit + 1)


@dataclass(frozen=True)
class StoredFile:
    file_name: str
    content_type: str
    size_bytes: int
    storage_path: str


@contextmanager
def written_files() -> Iterator[list[Path]]:
    """Remove every file added to the list when the block fails.

    Commit after the block. A commit whose answer was lost may still have been accepted, and then
    its files must stay.
    """
    written: list[Path] = []
    try:
        yield written
    except BaseException:
        for path in written:
            try:
                path.unlink(missing_ok=True)
            except OSError:
                logger.warning("A failed upload requires private storage cleanup")
        raise


def private_root(folder: str) -> Path:
    return (settings.screenshot_storage_path.parent / folder).resolve()


def private_file(folder: str, storage_path: str) -> Path:
    root = private_root(folder)
    target = (root / storage_path).resolve()
    if root not in target.parents or not target.exists():
        raise ApiError("ATTACHMENT_FILE_NOT_FOUND", "This file is unavailable.", 404)
    return target


def store_private_file(
    folder: str,
    company_id: UUID,
    task_id: UUID,
    upload: Upload,
    *,
    max_mb: int,
    written: list[Path],
) -> StoredFile:
    """The path holds ids and a random name only, never what the sender called the file."""
    max_mb = min(max_mb, MAX_FILE_MB)
    content = upload.read(max_mb * MEGABYTE)
    if not content:
        raise ApiError("EMPTY_ATTACHMENT", "One of the files is empty. Remove it and send again.", 400)
    if len(content) > max_mb * MEGABYTE:
        raise ApiError(
            "ATTACHMENT_TOO_LARGE",
            f"Each file can be up to {max_mb} MB. Choose a smaller one.",
            413,
            {"limit_mb": max_mb},
        )
    root = private_root(folder)
    relative = Path(str(company_id)) / str(task_id) / uuid4().hex
    target = root / relative
    target.parent.mkdir(parents=True, exist_ok=True)
    written.append(target)
    with target.open("xb") as handle:
        handle.write(content)
        handle.flush()
        os.fsync(handle.fileno())
    sync_parent_directories(target, root)
    return StoredFile(
        file_name=clean_file_name(upload.filename),
        content_type=clean_media_type(upload.content_type),
        size_bytes=len(content),
        storage_path=relative.as_posix(),
    )


def store_bid_file(
    company_id: UUID, task_id: UUID, upload: Upload, *, max_mb: int, written: list[Path]
) -> StoredFile:
    return store_private_file(
        BID_FILES, company_id, task_id, upload, max_mb=max_mb, written=written
    )
