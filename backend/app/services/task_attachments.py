"""Stage bounded task files without embedding user filenames in storage paths."""

import logging
import os
import re
from pathlib import Path, PurePosixPath
from uuid import uuid4

from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.exceptions import ApiError
from app.models import AdminUser, Employee, Task, TaskAttachment
from app.storage.local import sync_parent_directories

MAX_TASK_ATTACHMENT_BYTES = 20 * 1024 * 1024
logger = logging.getLogger(__name__)


def clean_file_name(filename: str | None) -> str:
    """The name to show and download with. It is never part of a path."""
    name = PurePosixPath((filename or "attachment").replace("\\", "/")).name
    return (
        "".join(character for character in name if ord(character) >= 32 and ord(character) != 127)[
            :255
        ]
        or "attachment"
    )


def clean_media_type(content_type: str | None) -> str:
    media_type = (content_type or "application/octet-stream").split(";", 1)[0].strip()
    if len(media_type) > 150 or not re.fullmatch(
        r"[\w!#$&^.+-]+/[\w!#$&^.+-]+", media_type, re.ASCII
    ):
        return "application/octet-stream"
    return media_type


def stage_task_attachment(
    db: Session,
    task: Task,
    *,
    uploader: AdminUser | Employee,
    filename: str | None,
    content_type: str | None,
    content: bytes,
) -> TaskAttachment:
    """The caller commits its activity/notification transaction after staging.

    Remove a new file on a known pre-commit failure. Once the caller attempts a
    commit, retain it even if the reply is lost: that transaction may have been
    accepted, and deleting the file would destroy the accepted attachment.
    """
    if uploader.company_id != task.company_id:
        raise ApiError("FORBIDDEN", "The attachment is outside your company.", 403)
    if not content:
        raise ApiError("EMPTY_ATTACHMENT", "The selected file is empty.", 400)
    if len(content) > MAX_TASK_ATTACHMENT_BYTES:
        raise ApiError("ATTACHMENT_TOO_LARGE", "Attachments must be 20 MB or smaller.", 413)
    name = clean_file_name(filename)
    media_type = clean_media_type(content_type)
    relative = Path(str(task.company_id)) / str(task.id) / uuid4().hex
    root = (settings.screenshot_storage_path.parent / "task-attachments").resolve()
    target = (root / relative).resolve()
    if root not in target.parents:
        raise ApiError("INVALID_ATTACHMENT_PATH", "The attachment path is unavailable.", 400)
    target.parent.mkdir(parents=True, exist_ok=True)
    created = False
    try:
        with target.open("xb") as handle:
            created = True
            handle.write(content)
            handle.flush()
            os.fsync(handle.fileno())
        sync_parent_directories(target, root)
        attachment = TaskAttachment(
            company_id=task.company_id,
            task_id=task.id,
            uploader_admin_user_id=uploader.id if isinstance(uploader, AdminUser) else None,
            uploader_employee_id=uploader.id if isinstance(uploader, Employee) else None,
            file_name=name,
            content_type=media_type,
            size_bytes=len(content),
            storage_path=relative.as_posix(),
        )
        db.add(attachment)
        db.flush()
    except Exception:
        try:
            db.rollback()
        finally:
            if created:
                try:
                    target.unlink(missing_ok=True)
                except OSError:
                    logger.warning("A failed task upload requires private storage cleanup")
        raise
    return attachment
