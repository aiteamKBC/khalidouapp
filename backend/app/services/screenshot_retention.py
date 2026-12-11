from datetime import UTC, datetime
import os
import re
from pathlib import Path
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Screenshot
from app.domain.screenshot_retention import screenshot_cutoff
from app.storage.local import LocalScreenshotStorage


def cleanup_expired_screenshots(
    db: Session,
    *,
    now: datetime | None = None,
    batch_size: int = 200,
) -> int:
    """Delete expired screenshot files and soft-delete their database records.

    Work is committed in bounded batches. A single unbounded transaction could
    exceed PostgreSQL's idle-in-transaction timeout on a large backlog, roll
    back after the files were already unlinked, and leave the records forever
    "live" — so every later run re-selected the same rows and never made
    progress. Committing each batch guarantees forward progress.
    """
    current_time = now or datetime.now(UTC)
    storage = LocalScreenshotStorage()
    deleted = 0
    cutoff = screenshot_cutoff(current_time)
    while True:
        screenshots = db.scalars(
            select(Screenshot)
            .where(
                Screenshot.captured_at < cutoff,
                Screenshot.deleted_at.is_(None),
            )
            .limit(batch_size)
        ).all()
        if not screenshots:
            break
        for screenshot in screenshots:
            storage.delete(screenshot.storage_path)
            if screenshot.thumbnail_path:
                storage.delete(screenshot.thumbnail_path)
            screenshot.deleted_at = current_time
            screenshot.status = "expired"
            db.add(screenshot)
            deleted += 1
        # Keep each transaction bounded independently of company settings.
        db.commit()
    return deleted


_IMAGE_NAME = re.compile(r"^[a-f0-9-]{36}(?:\.thumb)?\.(?:jpg|webp)$", re.I)


def cleanup_orphan_screenshot_files(
    storage: LocalScreenshotStorage, *, now: datetime, limit: int = 2000
) -> dict:
    """Expire old app image objects even if their database row was lost.

    Only the application's UUID/UUID/YYYY/MM/DD/image layout is eligible. A
    recent file mtime, symlink, unknown filename or invalid date is preserved.
    No image contents are read. The deletion budget bounds each maintenance run.
    """
    cutoff = screenshot_cutoff(now)
    result = {"removed_files": 0, "removed_bytes": 0, "failures": 0, "complete": True}
    root = storage.root
    if not root.is_dir():
        return result
    def image_paths():
        for directory, names, files in os.walk(root, followlinks=False):
            parent = Path(directory)
            depth = len(parent.relative_to(root).parts)
            names[:] = [name for name in names if depth < 5 and not (parent / name).is_symlink()]
            if depth == 5:
                for name in files:
                    yield parent / name

    for path in image_paths():
        parts = path.relative_to(root).parts
        if len(parts) != 6 or not _IMAGE_NAME.fullmatch(parts[-1]):
            continue
        try:
            UUID(parts[0])
            UUID(parts[1])
            day = datetime(int(parts[2]), int(parts[3]), int(parts[4]), tzinfo=UTC)
            if day.date() >= cutoff.date() or any(
                root.joinpath(*parts[:depth]).is_symlink() for depth in range(1, 7)
            ):
                continue
            resolved = storage.resolve(str(path.relative_to(root)))
            stat = resolved.stat()
            if not resolved.is_file() or stat.st_mtime >= cutoff.timestamp():
                continue
            resolved.unlink()
            result["removed_files"] += 1
            result["removed_bytes"] += stat.st_size
            if result["removed_files"] >= limit:
                result["complete"] = False
                break
        except (ValueError, FileNotFoundError):
            continue
        except OSError:
            result["failures"] += 1
    return result
