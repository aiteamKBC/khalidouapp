"""What happens to auctions by itself, each minute: closing on time and the closing reminder."""

import logging
from datetime import UTC, datetime, timedelta
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.models import AuctionHouse, Task, TaskAuction
from app.services import auction_settings
from app.services.auction_round_common import CLOSED, OPEN, in_utc
from app.services.auction_rounds import tell_closed, tell_round
from app.services.auction_task_common import task_values
from app.services.auction_task_notices import named
from app.services.task_workflow import record_task_activity

logger = logging.getLogger(__name__)

CLOSINGS_PER_RUN = 100


def _due_reminders(db: Session, now: datetime) -> list[tuple[UUID, UUID]]:
    """(round, task) for open rounds inside their house's reminder time."""
    rows = db.execute(
        select(
            TaskAuction.id,
            TaskAuction.task_id,
            TaskAuction.company_id,
            TaskAuction.house_id,
            TaskAuction.closes_at,
        )
        .join(AuctionHouse, AuctionHouse.id == TaskAuction.house_id)
        .where(
            TaskAuction.state == OPEN,
            TaskAuction.closes_at > now,
            TaskAuction.reminded_at.is_(None),
            AuctionHouse.status == "active",
        )
        .order_by(TaskAuction.closes_at)
    ).all()
    houses: dict[UUID, set[UUID]] = {}
    for row in rows:
        houses.setdefault(row.company_id, set()).add(row.house_id)
    hours = {
        house_id: values["auction.close_reminder_hours"]
        for company_id, house_ids in houses.items()
        for house_id, values in auction_settings.values_for_houses(
            db, company_id, house_ids
        ).items()
    }
    return [
        (row.id, row.task_id)
        for row in rows
        if hours[row.house_id] is not None
        and in_utc(row.closes_at) <= now + timedelta(hours=hours[row.house_id])
    ]


def _claim(
    db: Session, round_id: UUID, task_id: UUID
) -> tuple[Task, AuctionHouse, TaskAuction] | None:
    """Lock one round for the job. None when a manager or another process has it right now."""
    if (
        db.scalar(select(Task.id).where(Task.id == task_id).with_for_update(skip_locked=True))
        is None
    ):
        return None
    round_ = db.scalar(
        select(TaskAuction)
        .where(TaskAuction.id == round_id, TaskAuction.state == OPEN)
        .with_for_update(skip_locked=True)
        .execution_options(populate_existing=True)
    )
    if round_ is None:
        return None
    task = db.get(Task, task_id, populate_existing=True)
    house = db.get(AuctionHouse, round_.house_id, populate_existing=True)
    return (task, house, round_) if task is not None and house is not None else None


def _close_due(db: Session, round_id: UUID, task_id: UUID) -> bool:
    claimed = _claim(db, round_id, task_id)
    if claimed is None:
        return False
    task, house, round_ = claimed
    if in_utc(round_.closes_at) > datetime.now(UTC):  # given more time a moment ago
        return False
    round_.state = CLOSED
    # Nobody did this, so there is an entry in the task's history but none in the audit log.
    record_task_activity(db, task, "auction_closed")
    tell_closed(db, task, house, round_, None, task_values(db, task))
    return True


def _remind(db: Session, round_id: UUID, task_id: UUID) -> bool:
    claimed = _claim(db, round_id, task_id)
    if claimed is None:
        return False
    task, house, round_ = claimed
    now = datetime.now(UTC)
    values = task_values(db, task)
    hours = values["auction.close_reminder_hours"]
    closes_at = in_utc(round_.closes_at)
    if (
        round_.reminded_at is not None
        or hours is None
        or not now < closes_at <= now + timedelta(hours=hours)
    ):
        return False
    round_.reminded_at = now
    # Shorter than the reminder time: people were told it opened just as recently.
    if closes_at - in_utc(round_.opens_at) <= timedelta(hours=hours):
        return True
    house_en, house_ar = named(house)
    tell_round(
        db, task, house, round_, None, values["notifications.auction_closing"],
        kind="house_auction_closing",
        title=("Auction closing soon", "المزاد على وشك الإغلاق"),
        to_bidders=(
            f"Bidding on “{task.name}” in {house_en} closes soon. You have not sent a bid yet.",
            f"يُغلق مزاد «{task.name}» في {house_ar} قريبًا، ولم ترسل عرضًا بعد.",
        ),
        to_managers=(
            f"Bidding on “{task.name}” in {house_en} closes soon.",
            f"يُغلق مزاد «{task.name}» في {house_ar} قريبًا.",
        ),
    )
    return True


def run_due(db: Session) -> int:
    """Close the rounds whose time has passed and send the closing reminders. How many it did.

    Every process runs this each minute. A round is one short transaction with its rows locked, so
    two processes never do the same one, and one that fails does not stop the others.
    """
    if not settings.auction_houses_enabled:
        return 0
    now = datetime.now(UTC)
    closings = [
        (round_id, task_id)
        for round_id, task_id in db.execute(
            select(TaskAuction.id, TaskAuction.task_id)
            .where(TaskAuction.state == OPEN, TaskAuction.closes_at <= now)
            .order_by(TaskAuction.closes_at)
            .limit(CLOSINGS_PER_RUN)
        )
    ]
    reminders = _due_reminders(db, now)
    db.rollback()  # Ends the reading transaction before the first lock is taken.
    done = 0
    for step, due in ((_close_due, closings), (_remind, reminders)):
        for round_id, task_id in due:
            try:
                changed = step(db, round_id, task_id)
                if changed:
                    db.commit()
                    done += 1
                else:
                    db.rollback()
            except Exception as error:
                db.rollback()
                # SQL errors carry their parameters, so only the kind of error is logged.
                logger.error("An auction round was not updated (%s), will retry", type(error).__name__)
    return done
