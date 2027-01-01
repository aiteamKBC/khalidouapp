"""Comments on a house task, and which of them the person doing the work may read.

Managers talk about the bids while an auction runs, and about what went wrong while returned work
waits for the next person. Neither is for whoever gets the work, unless the manager says so.
"""

from collections.abc import Mapping
from typing import Any

from sqlalchemy import ColumnElement, and_, exists, func, or_, select
from sqlalchemy.orm import Session, aliased, with_expression

from app.models import Task, TaskAuction, TaskAward, TaskComment
from app.services.auction_task_common import person

MAX_ENTRIES = 200  # the same reading limit as the old task workspace


def outside_auctions(task: Task) -> ColumnElement[bool]:
    """SQL condition on ``TaskComment``: not written while the bids were open or being decided."""
    return ~(
        exists()
        .where(
            TaskAuction.task_id == task.id,
            TaskComment.created_at >= TaskAuction.opens_at,
            or_(TaskAuction.ended_at.is_(None), TaskComment.created_at <= TaskAuction.ended_at),
        )
        .correlate(TaskComment)
    )


def _between_people(task: Task) -> ColumnElement[bool]:
    """Written by a manager after work came back and before somebody had it again."""
    failed, later = aliased(TaskAward), aliased(TaskAward)
    return and_(
        TaskComment.admin_user_id.is_not(None),
        exists()
        .where(
            failed.task_id == task.id,
            failed.failed_at.is_not(None),
            failed.failed_at <= TaskComment.created_at,
            ~exists()
            .where(
                later.task_id == task.id,
                later.created_at > failed.created_at,
                later.created_at <= TaskComment.created_at,
            )
            .correlate(failed, TaskComment),
        )
        .correlate(TaskComment),
    )


def for_worker(task: Task) -> ColumnElement[bool]:
    """SQL condition on ``TaskComment``: the people on the work may read it."""
    return or_(
        TaskComment.for_worker.is_(True), and_(outside_auctions(task), ~_between_people(task))
    )


def latest_comments(
    db: Session, task: Task, *where: ColumnElement[bool]
) -> list[tuple[TaskComment, bool]]:
    """The latest ones, oldest first, each with whether it is kept from the people on the work."""
    rows = db.execute(
        select(TaskComment, for_worker(task))
        .options(with_expression(TaskComment.revision_count, func.json_array_length(TaskComment.revisions)))
        .execution_options(populate_existing=True)
        .where(TaskComment.task_id == task.id, *where)
        .order_by(TaskComment.created_at.desc())
        .limit(MAX_ENTRIES)
    ).all()
    return [(comment, not shown) for comment, shown in reversed(rows)]


def comment_line(
    row: TaskComment, private: bool, author: Mapping[str, Any] | None
) -> dict[str, Any]:
    return {
        "id": str(row.id),
        "body": row.body,
        "author": person(author),
        "created_at": row.created_at.isoformat(),
        "private": private,
        "revision": row.revision_count or 0,
        "mention": row.mention,
        "reply_to": str(row.reply_to) if row.reply_to else None,
    }
