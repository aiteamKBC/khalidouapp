import os
from pathlib import Path
from uuid import uuid4

from app.core.config import settings


def sync_parent_directories(path: Path, root: Path) -> None:
    """Persist new directory entries on POSIX before acknowledging private media."""
    if os.name == "nt":
        return  # Windows has no equivalent directory file descriptor API.
    directory = path.parent
    stop = root.parent
    if root not in path.parents:
        raise ValueError("Media must remain inside its configured storage root")
    while True:
        descriptor = os.open(directory, os.O_RDONLY | os.O_DIRECTORY)
        try:
            os.fsync(descriptor)
        finally:
            os.close(descriptor)
        if directory == stop:
            break
        directory = directory.parent


class LocalScreenshotStorage:
    """Store private screenshot files below the configured local root."""

    def __init__(self, root: Path | None = None) -> None:
        self.root = (root or settings.screenshot_storage_path).resolve()

    def resolve(self, relative_path: str) -> Path:
        """Resolve a private storage path without allowing it to escape the root."""
        path = (self.root / relative_path).resolve()
        try:
            path.relative_to(self.root)
        except ValueError as exc:
            raise ValueError(
                "Storage path must remain inside the screenshot storage root."
            ) from exc
        if path == self.root:
            raise ValueError("Storage path must identify a file below the screenshot storage root.")
        return path

    def save(self, relative_path: str, content: bytes) -> Path:
        path = self.resolve(relative_path)
        path.parent.mkdir(parents=True, exist_ok=True)
        temporary_path = path.with_name(f".{path.name}.{uuid4().hex}.tmp")
        created = False
        try:
            with temporary_path.open("xb") as handle:
                created = True
                handle.write(content)
                handle.flush()
                os.fsync(handle.fileno())
            temporary_path.replace(path)
            sync_parent_directories(path, self.root)
        finally:
            if created:
                temporary_path.unlink(missing_ok=True)
        return path

    def delete(self, relative_path: str) -> bool:
        path = self.resolve(relative_path)
        if not path.is_file():
            return False
        path.unlink()
        return True
